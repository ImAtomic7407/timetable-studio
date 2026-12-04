import { clearAll, clearPerson, db } from "./store";

/**
 * The phone's vault: one person per phone.
 *
 * A random data key (AES-GCM 256) seals everything kept for the person (pack,
 * photos, queue, and their sign-in). That key is itself wrapped by a key made
 * from the password (or card code) plus the date of birth with PBKDF2-SHA256,
 * so changing the password re-wraps one small key and leaves the rest alone.
 * Nothing secret is ever put in localStorage; only the open parts sit in
 * IndexedDB (salt, rounds, the wrapped key, a wrong-tries counter).
 *
 * Unlocking opens a 30-minute window in memory. A fifth wrong try wipes the lot.
 */

export const VAULT_ROUNDS = 310_000;
export const WINDOW_MS = 30 * 60 * 1000;
export const MAX_WRONG = 5;

let rounds = VAULT_ROUNDS;
/** For tests only: fewer rounds so the checks run fast. Never called by app code. */
export function setRoundsForTests(n: number): void { rounds = n; }

export type Sealed = { iv: Uint8Array; ct: ArrayBuffer };

/**
 * One way in. Each door wraps the same data key: "password" and "card" with PBKDF2 from the secret
 * plus the date of birth, "server" with HKDF from the mark key the college gives this person on this
 * device at every online sign-in (kept only sealed inside the vault, so it opens nothing offline).
 * At most one door per method.
 */
export type DoorMethod = "password" | "card" | "server";
type Door = { method: DoorMethod; salt: Uint8Array; rounds: number; wrapIv: Uint8Array; wrapped: ArrayBuffer };
type Owner = {
  userId: string; username: string; name: string; kind: "student" | "teacher"; rollNo?: string | null;
  doors?: Door[]; payload: Sealed; failures: number;
  /** Records made before doors: one wrap, by password or card. Read as a single door. */
  usesCard?: boolean; salt?: Uint8Array; rounds?: number; wrapIv?: Uint8Array; wrapped?: ArrayBuffer;
};

function doorsOf(o: Owner): Door[] {
  if (o.doors) return o.doors;
  if (!o.salt || !o.wrapIv || !o.wrapped) return [];
  return [{ method: o.usesCard ? "card" : "password", salt: o.salt, rounds: o.rounds ?? VAULT_ROUNDS, wrapIv: o.wrapIv, wrapped: o.wrapped }];
}

/** The record as stored from now on: doors only, the old single-wrap fields dropped. */
function withDoors(o: Owner, doors: Door[]): Owner {
  const { usesCard: _u, salt: _s, rounds: _r, wrapIv: _i, wrapped: _w, ...rest } = o;
  return { ...rest, doors };
}

/** Open while the window lasts: `key` seals and opens data, `raw` (never leaves this file) only re-wraps. */
let unlocked: { key: CryptoKey; raw: CryptoKey; at: number } | null = null;

const enc = new TextEncoder();
const dec = new TextDecoder();
const bytes = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const buf = (u: Uint8Array) => u as unknown as BufferSource;

/** A card code is read the same however it was typed. */
const normalise = (secret: string, usesCard: boolean) => (usesCard ? secret.replace(/[\s-]/g, "").toUpperCase() : secret);

async function derive(secret: string, birthDate: string | null, salt: Uint8Array, n: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", enc.encode(`${secret}\u0000${birthDate ?? ""}`), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: buf(salt), iterations: n },
    base, { name: "AES-GCM", length: 256 }, false, ["wrapKey", "unwrapKey"],
  );
}

const DOOR_INFO = "dmu-vault-door";

async function serverKek(serverKey: string, salt: Uint8Array): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", enc.encode(serverKey), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: buf(salt), info: enc.encode(DOOR_INFO) },
    base, { name: "AES-GCM", length: 256 }, false, ["wrapKey", "unwrapKey"],
  );
}

/** The key that opens one door (the date counts only for password and card doors). */
function kekFor(door: Pick<Door, "method" | "salt" | "rounds">, secret: string, birthDate: string | null): Promise<CryptoKey> {
  if (door.method === "server") return serverKek(secret, door.salt);
  return derive(normalise(secret, door.method === "card"), birthDate, door.salt, door.rounds);
}

async function makeDoor(method: DoorMethod, secret: string, birthDate: string | null, dek: CryptoKey): Promise<Door> {
  const salt = bytes(16);
  const n = method === "server" ? 0 : rounds;
  const kek = await kekFor({ method, salt, rounds: n }, secret, birthDate);
  const wrapIv = bytes(12);
  const wrapped = await crypto.subtle.wrapKey("raw", dek, kek, { name: "AES-GCM", iv: buf(wrapIv) });
  return { method, salt, rounds: n, wrapIv, wrapped };
}

async function sealWith(key: CryptoKey, value: unknown): Promise<Sealed> {
  const iv = bytes(12);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: buf(iv) }, key, enc.encode(JSON.stringify(value)));
  return { iv, ct };
}
async function unsealWith(key: CryptoKey, rec: Sealed): Promise<unknown> {
  return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: buf(rec.iv) }, key, rec.ct)));
}

async function owner(): Promise<Owner | null> {
  return ((await (await db()).get("vault", "owner")) as Owner | undefined) ?? null;
}

const lockListeners = new Set<() => void>();

/** Run `fn` whenever the phone's copy is closed (locked, the person forgotten, or everything cleared). */
export function onLock(fn: () => void): () => void {
  lockListeners.add(fn);
  return () => lockListeners.delete(fn);
}

const openListeners = new Set<() => void>();

/** Run `fn` whenever the copy opens (a new vault, a right door, the college's key): the pack and waiting uploads start then. */
export function onOpen(fn: () => void): () => void {
  openListeners.add(fn);
  return () => openListeners.delete(fn);
}

function opened(): void {
  for (const fn of openListeners) { try { fn(); } catch { /* a listener must not keep the copy shut */ } }
}

function close(): void {
  unlocked = null;
  for (const fn of lockListeners) { try { fn(); } catch { /* a listener must not keep the phone open */ } }
}

export async function wipeAll(): Promise<void> {
  close();
  await clearAll();
}

/** Forget the person (vault, pack, photos) but keep unsent marks: each is signed, so it is sent whenever the server can be reached, with no sign-in. */
export async function wipePerson(): Promise<void> {
  close();
  await clearPerson();
}

export type VaultOwner = {
  userId: string; username: string; name: string; kind: "student" | "teacher"; rollNo: string | null;
  /** The ways the person can open it with no college: password, card or both. `usesCard` = a card door. */
  doors: ("password" | "card")[]; usesCard: boolean;
};

export async function vaultOwner(): Promise<VaultOwner | null> {
  const o = await owner();
  if (!o) return null;
  const doors = doorsOf(o).map((d) => d.method).filter((m): m is "password" | "card" => m !== "server");
  return { userId: o.userId, username: o.username, name: o.name, kind: o.kind, rollNo: o.rollNo ?? null, doors, usesCard: doors.includes("card") };
}

export async function createVault(p: {
  userId: string; username?: string; name: string; kind: "student" | "teacher"; secret: string; birthDate: string | null;
  token: string; user: unknown; usesCard?: boolean; rollNo?: string | null;
  /** The mark key from the sign-in reply: adds the server door, so later online sign-ins reopen this vault. */
  serverKey?: string;
}, now: Date = new Date()): Promise<void> {
  // One person per phone. The waiting marks (queue) and their notes (meta) stay: they are signed and
  // go to the server by themselves, whoever signs in next.
  await wipePerson();
  const dek = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  const doors = [await makeDoor(p.usesCard === true ? "card" : "password", p.secret, p.birthDate, dek)];
  if (p.serverKey) doors.push(await makeDoor("server", p.serverKey, null, dek));
  const payload = await sealWith(dek, { token: p.token, user: p.user, birthDate: p.birthDate });
  const record: Owner = {
    userId: p.userId, username: (p.username ?? "").toLowerCase(), name: p.name, kind: p.kind, rollNo: p.rollNo ?? null,
    doors, payload, failures: 0,
  };
  await (await db()).put("vault", record, "owner");
  const key = await crypto.subtle.importKey("raw", await crypto.subtle.exportKey("raw", dek), "AES-GCM", false, ["encrypt", "decrypt"]);
  unlocked = { key, raw: dek, at: now.getTime() };
  opened();
}

async function openDoor(door: Door, secret: string, birthDate: string | null, now: Date): Promise<boolean> {
  try {
    const kek = await kekFor(door, secret, birthDate);
    const algo = { name: "AES-GCM", length: 256 } as const;
    const params = { name: "AES-GCM", iv: buf(door.wrapIv) };
    const key = await crypto.subtle.unwrapKey("raw", door.wrapped, kek, params, algo, false, ["encrypt", "decrypt"]);
    const raw = await crypto.subtle.unwrapKey("raw", door.wrapped, kek, params, algo, true, ["encrypt", "decrypt"]);
    unlocked = { key, raw, at: now.getTime() };
    opened();
    return true;
  } catch {
    return false;
  }
}

/**
 * Open with the password or card (and date). `method` picks the door; with none, both are tried.
 * A miss counts once toward the five, whichever door; `count: false` is for a sign-in the college has
 * just accepted (the person is known to be right; the door may simply be out of date).
 */
export async function unlock(
  secret: string, birthDate: string | null, now: Date = new Date(), method?: "password" | "card", opts: { count?: boolean } = {},
): Promise<"ok" | "wrong" | "wiped"> {
  const o = await owner();
  if (!o) return "wrong";
  const doors = doorsOf(o).filter((d) => d.method !== "server" && (!method || d.method === method));
  for (const d of doors) {
    if (await openDoor(d, secret, birthDate, now)) {
      if (o.failures) await (await db()).put("vault", { ...o, failures: 0 }, "owner");
      return "ok";
    }
  }
  unlocked = null;
  if (opts.count === false) return "wrong";
  const failures = o.failures + 1;
  if (failures >= MAX_WRONG) {
    await wipePerson();
    return "wiped";
  }
  await (await db()).put("vault", { ...o, failures }, "owner");
  return "wrong";
}

/** Open with the key from an online sign-in. A miss is not a guess (the device was stopped and got a new key): nothing is counted. */
export async function unlockWithServerKey(serverKey: string, now: Date = new Date()): Promise<boolean> {
  const o = await owner();
  const door = o && doorsOf(o).find((d) => d.method === "server");
  if (!o || !door) return false;
  if (!(await openDoor(door, serverKey, null, now))) { unlocked = null; return false; }
  if (o.failures) await (await db()).put("vault", { ...o, failures: 0 }, "owner");
  return true;
}

/**
 * Add or replace a door while the vault is open (the person has just signed in online). The date is
 * the one kept inside the sealed sign-in unless one is given. A card door may record the student's roll number.
 */
export async function addDoor(method: DoorMethod, secret: string, now?: Date, opts: { birthDate?: string | null; rollNo?: string | null } = {}): Promise<void> {
  await needKey(now);
  const o = await owner();
  if (!o || !unlocked) throw new Error("locked");
  const date = opts.birthDate !== undefined ? opts.birthDate : ((await unsealWith(unlocked.key, o.payload)) as { birthDate: string | null }).birthDate;
  const door = await makeDoor(method, secret, method === "server" ? null : date, unlocked.raw);
  const doors = [...doorsOf(o).filter((d) => d.method !== method), door];
  const next = withDoors({ ...o, failures: 0 }, doors);
  if (method === "card" && opts.rollNo) next.rollNo = opts.rollNo;
  await (await db()).put("vault", next, "owner");
}

/** Close the 30-minute window at once (nothing stored changes). */
export function lockNow(): void {
  close();
}

/** The key that seals and opens data, while the 30-minute window lasts (it closes at exactly 30:00, and if the clock moves back). */
export async function openKey(now: Date = new Date()): Promise<CryptoKey | null> {
  if (!unlocked) return null;
  const age = now.getTime() - unlocked.at;
  return age >= 0 && age < WINDOW_MS ? unlocked.key : null;
}

async function needKey(now?: Date): Promise<CryptoKey> {
  const k = await openKey(now);
  if (!k) throw new Error("locked");
  return k;
}

export async function seal(value: unknown, now?: Date): Promise<Sealed> {
  return sealWith(await needKey(now), value);
}
export async function unseal(rec: Sealed, now?: Date): Promise<unknown> {
  return unsealWith(await needKey(now), rec);
}

/** Seal raw bytes (a kept file) without turning them into text first. */
export async function sealBytes(data: ArrayBuffer, now?: Date): Promise<Sealed> {
  const iv = bytes(12);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: buf(iv) }, await needKey(now), data);
  return { iv, ct };
}
export async function unsealBytes(rec: Sealed, now?: Date): Promise<ArrayBuffer> {
  return crypto.subtle.decrypt({ name: "AES-GCM", iv: buf(rec.iv) }, await needKey(now), rec.ct);
}

/** The sign-in kept for the person (token and user), once unlocked. */
export async function openSession(now?: Date): Promise<{ token: string; user: unknown } | null> {
  const o = await owner();
  if (!o) return null;
  const p = (await unsealWith(await needKey(now), o.payload)) as { token: string; user: unknown };
  return { token: p.token, user: p.user };
}

/** The password changed: wrap the same data key again in the password door, so nothing sealed is lost and the card door still works. Needs the phone open. */
export async function rewrap(newSecret: string, birthDate?: string | null, now?: Date): Promise<void> {
  await addDoor("password", newSecret, now, birthDate === undefined ? {} : { birthDate });
}

/** Keep a newer token in the vault (after a fresh sign-in as the same person). */
export async function updateSession(token: string, user: unknown, now?: Date): Promise<void> {
  const o = await owner();
  if (!o) return;
  const key = await needKey(now);
  const old = (await unsealWith(key, o.payload)) as { birthDate?: string | null };
  const payload = await sealWith(key, { token, user, birthDate: old.birthDate ?? null });
  await (await db()).put("vault", { ...o, payload }, "owner");
}
