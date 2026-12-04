import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { addDoor, createVault, lockNow, onOpen, openKey, openSession, rewrap, seal, setRoundsForTests, unseal, unlock, unlockWithServerKey, vaultOwner, wipeAll, wipePerson } from "./vault";
import { db } from "./store";

const T0 = new Date("2026-11-20T10:00:00.000Z");
const at = (ms: number) => new Date(T0.getTime() + ms);
const MIN = 60_000;

const ana = { userId: "u1", username: "ana", name: "Ana", kind: "student" as const, secret: "pass-one", birthDate: "2006-01-01", token: "tok-1", user: { id: "u1" } };

beforeEach(async () => {
  setRoundsForTests(1000);
  await wipeAll();
});

describe("vault: one person per phone", () => {
  it("unlocks with the right secret and date, refuses the wrong ones", async () => {
    await createVault(ana);
    expect(await unlock("pass-one", "2006-01-01", T0)).toBe("ok");
    expect(await unlock("pass-two", "2006-01-01", T0)).toBe("wrong");
    expect(await unlock("pass-one", "2006-01-02", T0)).toBe("wrong");
    expect(await unlock("pass-one", null, T0)).toBe("wrong");
  });

  it("keeps the 30-minute window to exactly 30:00, and closes it if the clock moves back", async () => {
    await createVault(ana);
    expect(await unlock("pass-one", "2006-01-01", T0)).toBe("ok");
    expect(await openKey(at(29 * MIN + 59_999))).not.toBeNull();
    expect(await openKey(at(30 * MIN))).toBeNull();
    expect(await openKey(at(30 * MIN + 1000))).toBeNull();
    expect(await openKey(at(-1000))).toBeNull();
    // A fresh unlock opens a fresh window.
    expect(await unlock("pass-one", "2006-01-01", at(40 * MIN))).toBe("ok");
    expect(await openKey(at(41 * MIN))).not.toBeNull();
  });

  it("4 wrong then right is fine; the 5th wrong wipes the phone", async () => {
    await createVault(ana);
    for (let i = 0; i < 4; i++) expect(await unlock("nope", "2006-01-01", T0)).toBe("wrong");
    expect(await unlock("pass-one", "2006-01-01", T0)).toBe("ok");
    // The count starts again after a right answer.
    for (let i = 0; i < 4; i++) expect(await unlock("nope", "2006-01-01", T0)).toBe("wrong");
    expect(await unlock("nope", "2006-01-01", T0)).toBe("wiped");
    expect(await vaultOwner()).toBeNull();
    expect(await unlock("pass-one", "2006-01-01", T0)).toBe("wrong");
    expect(await openKey(T0)).toBeNull();
  });

  it("the 5th wrong clears the vault, pack and photos but keeps the waiting items", async () => {
    await createVault(ana);
    const d = await db();
    await d.put("pack", { x: 1 }, "home");
    await d.put("photos", { x: 1 }, "s1");
    await d.put("queue", { x: 1 }, "q1");
    await d.put("meta", { x: 1 }, "note");
    for (let i = 0; i < 4; i++) await unlock("nope", "2006-01-01", T0);
    expect(await unlock("nope", "2006-01-01", T0)).toBe("wiped");
    expect(await vaultOwner()).toBeNull();
    expect(await d.count("pack")).toBe(0);
    expect(await d.count("photos")).toBe(0);
    expect(await d.count("queue")).toBe(1);
    expect(await d.count("meta")).toBe(1);
  });

  it("wiping the person (sign-out, changed password) also keeps the waiting items", async () => {
    await createVault(ana);
    const d = await db();
    await d.put("queue", { x: 1 }, "q1");
    await wipePerson();
    expect(await vaultOwner()).toBeNull();
    expect(await d.count("queue")).toBe(1);
    await wipeAll();
    expect(await d.count("queue")).toBe(0);
  });

  it("a second person replaces the first: their rows are gone, the waiting marks stay", async () => {
    await createVault(ana);
    const d = await db();
    await d.put("pack", { x: 1 }, "home");
    await d.put("photos", { x: 1 }, "s1");
    await d.put("queue", { x: 1 }, "q1");
    await createVault({ ...ana, userId: "u2", username: "ben", name: "Ben", secret: "pass-ben", token: "tok-2" });
    expect((await vaultOwner())?.userId).toBe("u2");
    expect(await d.count("pack")).toBe(0);
    expect(await d.count("photos")).toBe(0);
    expect(await d.count("queue")).toBe(1);
    expect(await unlock("pass-one", "2006-01-01", T0)).toBe("wrong");
  });

  it("holds the sign-in for the person once unlocked, and nothing readable in the open", async () => {
    await createVault(ana);
    expect(await unlock("pass-one", "2006-01-01", T0)).toBe("ok");
    expect(await openSession(T0)).toEqual({ token: "tok-1", user: { id: "u1" } });
    const raw = JSON.stringify(await (await db()).get("vault", "owner"), (_k, v) => (v instanceof ArrayBuffer || ArrayBuffer.isView(v) ? "[bytes]" : v));
    for (const secret of ["tok-1", "pass-one", "2006-01-01"]) expect(raw).not.toContain(secret);
  });

  it("a card owner unlocks with the card code and date, whatever the case or dashes", async () => {
    await createVault({ ...ana, secret: "ABCDEFGH-IJKL", usesCard: true });
    expect((await vaultOwner())?.usesCard).toBe(true);
    expect(await unlock("abcdefgh ijkl", "2006-01-01", T0)).toBe("ok");
    expect(await unlock("ABCDEFGH-IJKM", "2006-01-01", T0)).toBe("wrong");
  });

  it("a teacher has no date", async () => {
    await createVault({ ...ana, kind: "teacher", birthDate: null });
    expect(await unlock("pass-one", null, T0)).toBe("ok");
  });
});

describe("seal and unseal", () => {
  it("round-trips while open and refuses when locked", async () => {
    await createVault(ana);
    await unlock("pass-one", "2006-01-01", T0);
    const rec = await seal({ a: [1, 2, 3], b: "x" }, T0);
    expect(await unseal(rec, T0)).toEqual({ a: [1, 2, 3], b: "x" });
    await expect(unseal(rec, at(31 * MIN))).rejects.toThrow();
    await expect(seal({ a: 1 }, at(31 * MIN))).rejects.toThrow();
  });

  it("another vault cannot open it", async () => {
    await createVault(ana);
    await unlock("pass-one", "2006-01-01", T0);
    const rec = await seal({ secret: true }, T0);
    await createVault({ ...ana, userId: "u2", secret: "pass-ben" });
    await unlock("pass-ben", "2006-01-01", T0);
    await expect(unseal(rec, T0)).rejects.toThrow();
  });
});

describe("rewrap (password changed)", () => {
  it("old secret refused, new one works, sealed data still reads", async () => {
    await createVault(ana);
    await unlock("pass-one", "2006-01-01", T0);
    const rec = await seal({ keep: "me" }, T0);
    await rewrap("pass-new", "2006-01-01", T0);
    expect(await unlock("pass-one", "2006-01-01", T0)).toBe("wrong");
    expect(await unlock("pass-new", "2006-01-01", T0)).toBe("ok");
    expect(await unseal(rec, T0)).toEqual({ keep: "me" });
  });

  it("needs the phone to be open", async () => {
    await createVault(ana);
    await expect(rewrap("pass-new", "2006-01-01", at(40 * MIN))).rejects.toThrow();
  });
});

describe("what goes in localStorage", () => {
  it("never the secret, date or token", async () => {
    const seen: string[] = [];
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: () => null,
      setItem: (k: string, v: string) => { seen.push(k + "=" + v); },
      removeItem: () => {},
    };
    try {
      await createVault(ana);
      await unlock("pass-one", "2006-01-01", T0);
      const { deviceId } = await import("./device");
      deviceId();
    } finally {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
    expect(seen.length).toBe(1);
    expect(seen[0]).toMatch(/^dmu\.device=[A-Za-z0-9_-]{22}$/);
  });
});

describe("doors: password, card and the college's key", () => {
  const CARD = "ABCD-EFGH-1234";

  it("password vault, card door added later: both open, data still reads", async () => {
    await createVault(ana, T0);
    const kept = await seal({ n: 1 }, T0);
    await addDoor("card", CARD, T0);
    lockNow();
    expect(await unlock("abcdefgh1234", "2006-01-01", T0, "card")).toBe("ok");
    expect(await unseal(kept, T0)).toEqual({ n: 1 });
    lockNow();
    expect(await unlock("pass-one", "2006-01-01", T0, "password")).toBe("ok");
    expect((await vaultOwner())?.usesCard).toBe(true);
  });

  it("the card door needs the date too", async () => {
    await createVault(ana, T0);
    await addDoor("card", CARD, T0);
    lockNow();
    expect(await unlock(CARD, "2006-01-02", T0, "card")).toBe("wrong");
  });

  it("the server door adds a card door without losing data after the window closed", async () => {
    await createVault({ ...ana, serverKey: "mark-key" }, T0);
    const kept = await seal({ n: 2 }, T0);
    const later = at(40 * MIN);
    expect(await openKey(later)).toBeNull();
    expect(await unlockWithServerKey("mark-key", later)).toBe(true);
    await addDoor("card", CARD, later);
    lockNow();
    expect(await unlock(CARD, "2006-01-01", later, "card")).toBe("ok");
    expect(await unseal(kept, later)).toEqual({ n: 2 });
  });

  it("a server key from another device does not open and does not count", async () => {
    await createVault({ ...ana, serverKey: "mark-key" }, T0);
    lockNow();
    for (let i = 0; i < 6; i++) expect(await unlockWithServerKey("other-key", T0)).toBe(false);
    expect(await openKey(T0)).toBeNull();
    expect(await unlock("pass-one", "2006-01-01", T0)).toBe("ok");
  });

  it("the server key never opens a password or card door, and the password never opens the server door", async () => {
    await createVault({ ...ana, serverKey: "mark-key" }, T0);
    lockNow();
    expect(await unlock("mark-key", null, T0)).toBe("wrong");
    expect(await unlockWithServerKey("pass-one", T0)).toBe(false);
  });

  it("a wrong card on a card door counts toward the five", async () => {
    await createVault({ ...ana, secret: CARD, usesCard: true }, T0);
    for (let i = 0; i < 4; i++) expect(await unlock("WRONGCARD", "2006-01-01", T0, "card")).toBe("wrong");
    expect(await unlock("WRONGCARD", "2006-01-01", T0, "card")).toBe("wiped");
    expect(await vaultOwner()).toBeNull();
  });

  it("misses on both doors add up to five", async () => {
    await createVault(ana, T0);
    await addDoor("card", CARD, T0);
    lockNow();
    for (let i = 0; i < 2; i++) expect(await unlock("x", "2006-01-01", T0, "card")).toBe("wrong");
    for (let i = 0; i < 2; i++) expect(await unlock("x", "2006-01-01", T0, "password")).toBe("wrong");
    expect(await unlock("x", "2006-01-01", T0, "password")).toBe("wiped");
  });

  it("a quiet try (the college just accepted the person) does not count", async () => {
    await createVault(ana, T0);
    lockNow();
    for (let i = 0; i < 6; i++) expect(await unlock("new-pass", "2006-01-01", T0, "password", { count: false })).toBe("wrong");
    expect(await unlock("pass-one", "2006-01-01", T0)).toBe("ok");
  });

  it("rewrap leaves the card door working", async () => {
    await createVault(ana, T0);
    await addDoor("card", CARD, T0);
    await rewrap("pass-two", undefined, T0);
    lockNow();
    expect(await unlock("pass-one", "2006-01-01", T0, "password")).toBe("wrong");
    expect(await unlock("pass-two", "2006-01-01", T0, "password")).toBe("ok");
    lockNow();
    expect(await unlock(CARD, "2006-01-01", T0, "card")).toBe("ok");
  });

  it("an old single-wrap record (made before doors) still opens and keeps its data", async () => {
    // Build the old shape by hand: one wrap by the password, no doors list.
    const enc = new TextEncoder();
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const base = await crypto.subtle.importKey("raw", enc.encode("pass-one\u00002006-01-01"), "PBKDF2", false, ["deriveKey"]);
    const kek = await crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 1000 }, base, { name: "AES-GCM", length: 256 }, false, ["wrapKey"]);
    const dek = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
    const wrapIv = crypto.getRandomValues(new Uint8Array(12));
    const wrapped = await crypto.subtle.wrapKey("raw", dek, kek, { name: "AES-GCM", iv: wrapIv });
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, dek, enc.encode(JSON.stringify({ token: "old-tok", user: { id: "u1" }, birthDate: "2006-01-01" })));
    await (await db()).put("vault", { userId: "u1", username: "ana", name: "Ana", kind: "student", usesCard: false, rollNo: null, salt, rounds: 1000, wrapIv, wrapped, payload: { iv, ct }, failures: 0 }, "owner");
    expect((await vaultOwner())?.doors).toEqual(["password"]);
    expect(await unlock("pass-one", "2006-01-01", T0)).toBe("ok");
    expect((await openSession(T0))?.token).toBe("old-tok");
    await addDoor("card", CARD, T0);
    lockNow();
    expect(await unlock(CARD, "2006-01-01", T0, "card")).toBe("ok");
    lockNow();
    expect(await unlock("pass-one", "2006-01-01", T0, "password")).toBe("ok");
  });
});

describe("told when the copy opens (the pack and waiting uploads start then)", () => {
  it("on a new vault, on every right door and on the college's key; never on a wrong try", async () => {
    let n = 0;
    const off = onOpen(() => { n++; });
    await createVault(ana, T0);
    await Promise.resolve();
    expect(n).toBe(1);
    await addDoor("server", "server-key-1", T0);
    lockNow();
    expect(await unlock("wrong", "2006-01-01", T0)).toBe("wrong");
    expect(n).toBe(1);
    expect(await unlock("pass-one", "2006-01-01", T0)).toBe("ok");
    expect(n).toBe(2);
    lockNow();
    expect(await unlockWithServerKey("server-key-1", T0)).toBe(true);
    expect(n).toBe(3);
    off();
    lockNow();
    await unlock("pass-one", "2006-01-01", T0);
    expect(n).toBe(3);
  });

  it("a listener that throws does not stop the vault opening", async () => {
    const off = onOpen(() => { throw new Error("boom"); });
    await createVault(ana, T0);
    expect(await openKey(T0)).not.toBeNull();
    off();
  });
});
