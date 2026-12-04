import { signedText, type ItemKind, type QueueItem } from "@core";
import { API_URL } from "../data/api/backendConfig";
import { deviceId } from "./device";
import { db } from "./store";
import { openKey, seal, unseal, vaultOwner } from "./vault";

/**
 * Marks made while the college computer cannot be reached (spec section 8). Each
 * mark is signed when it is made, with the mark key the server gave at the last
 * sign-in, and kept in the "queue" store in a form that can be sent while the app is
 * locked: it holds the class, a card code or student and present/absent, never a name,
 * phone or photo. It goes to the server by itself whenever the server answers
 * (`sendWaiting`), with no sign-in, and stays on the phone until the server has
 * answered it. An answer that refuses a mark is kept so the teacher can be told.
 */

export const MAX_PER_SEND = 20;
const KEY_ID = "markKey";

export type Answer = { outcome: "applied" | "already" | "refused" | "not_accepted"; status: number; code?: string; message?: string };
/** One waiting mark. `answer` is set once the server has given a final answer other than done. */
export type Waiting = { item: QueueItem; storedAt: string; answer?: Answer };
export type ItemResult = Answer & { itemId: string; repeated?: boolean };

// ---- pure parts ---------------------------------------------------------------------------

const b64url = (bytes: ArrayBuffer | Uint8Array) => {
  let bin = "";
  for (const b of new Uint8Array(bytes)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

/** A new item name: 16 random bytes, 22 characters. */
export function newItemId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return b64url(bytes);
}

/** The item signed with the mark key (HMAC-SHA256 over the text both sides build from `@core`). */
export async function signItem(parts: Omit<QueueItem, "sig">, markKey: string): Promise<QueueItem> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(markKey), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(signedText(parts)));
  return { ...parts, sig: b64url(mac) };
}

/** Waiting items that still need sending (no final answer yet), oldest first, cut into sends of at most 20. */
export function sendBatches(entries: Waiting[]): QueueItem[][] {
  const open = entries.filter((e) => !e.answer).sort((a, b) => a.item.madeAt.localeCompare(b.item.madeAt) || a.storedAt.localeCompare(b.storedAt));
  const out: QueueItem[][] = [];
  for (let i = 0; i < open.length; i += MAX_PER_SEND) out.push(open.slice(i, i + MAX_PER_SEND).map((e) => e.item));
  return out;
}

/**
 * What to do with each item after the server answered: `drop` (done, or done before),
 * `keep` with the answer (refused for good, or never accepted: shown to the teacher,
 * never sent again), or nothing for an item the reply did not mention (sent again later).
 */
export function readResults(sent: QueueItem[], results: ItemResult[]): { drop: string[]; keep: { itemId: string; answer: Answer }[] } {
  const byId = new Map(results.map((r) => [r.itemId, r]));
  const drop: string[] = [];
  const keep: { itemId: string; answer: Answer }[] = [];
  for (const it of sent) {
    const r = byId.get(it.itemId);
    if (!r) continue;
    if (r.outcome === "applied" || r.outcome === "already") drop.push(it.itemId);
    else if (r.status === 429) continue;
    else keep.push({ itemId: it.itemId, answer: { outcome: r.outcome, status: r.status, code: r.code, message: r.message } });
  }
  return { drop, keep };
}

/** Plain words for a mark the server did not apply (no connection words). */
export function notAppliedLine(a: Answer): string {
  if (a.outcome === "not_accepted") return "This mark could not be sent. Please mark it again.";
  return a.message ? `Not applied: ${a.message}` : "Not applied";
}

// ---- the phone's store ---------------------------------------------------------------------

/** Keep the mark key from this sign-in, sealed in the vault (needs the app unlocked). */
export async function saveMarkKey(markKey: string, now?: Date): Promise<void> {
  const owner = await vaultOwner();
  if (!owner) return;
  await (await db()).put("meta", { userId: owner.userId, sealed: await seal({ markKey }, now) }, KEY_ID);
}

async function loadMarkKey(userId: string, now?: Date): Promise<string | null> {
  const rec = (await (await db()).get("meta", KEY_ID)) as { userId: string; sealed: Parameters<typeof unseal>[0] } | undefined;
  if (!rec || rec.userId !== userId || !(await openKey(now))) return null;
  try {
    return ((await unseal(rec.sealed, now)) as { markKey: string }).markKey;
  } catch {
    return null;
  }
}

/** Sign and keep a mark made now. Returns null when there is no key (the app was never signed in online on this phone, or it is locked). */
export async function enqueue(kind: ItemKind, payload: object, now: Date = new Date()): Promise<QueueItem | null> {
  const owner = await vaultOwner();
  if (!owner) return null;
  const markKey = await loadMarkKey(owner.userId, now);
  if (!markKey) return null;
  const item = await signItem(
    { itemId: newItemId(), kind, userId: owner.userId, deviceId: deviceId(), madeAt: now.toISOString(), payload: JSON.stringify(payload) },
    markKey,
  );
  const entry: Waiting = { item, storedAt: now.toISOString() };
  await (await db()).put("queue", entry, item.itemId);
  return item;
}

export async function waiting(): Promise<Waiting[]> {
  return (await (await db()).getAll("queue")) as Waiting[];
}

/** Marks still to send, and the ones the server turned down (for a line on the Attendance screen). */
export async function counts(): Promise<{ toSend: number; notApplied: Waiting[] }> {
  const all = await waiting();
  return { toSend: all.filter((e) => !e.answer).length, notApplied: all.filter((e) => e.answer) };
}

let sending: Promise<number> | null = null;

/**
 * Send what is waiting. Safe to call from anywhere, any time (app start, coming back
 * online, the sign-in screen, while locked, after a wipe or sign-out): one send runs at
 * a time, an unreachable server just stops it quietly, and what the server did not answer
 * stays for next time. Returns how many items were taken off the phone.
 */
export function sendWaiting(fetchFn: typeof fetch = (...a) => fetch(...a), now: () => Date = () => new Date()): Promise<number> {
  sending ??= run(fetchFn, now).finally(() => { sending = null; });
  return sending;
}

async function run(fetchFn: typeof fetch, now: () => Date): Promise<number> {
  let done = 0;
  const d = await db();
  for (const batch of sendBatches(await waiting())) {
    let res: Response;
    try {
      res = await fetchFn(`${API_URL}/api/queue/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Sent-At": now().toISOString(), "X-Device-Id": deviceId() },
        body: JSON.stringify({ items: batch }),
        cache: "no-store",
      });
    } catch {
      return done; // not reachable: try again at the next chance
    }
    if (!res.ok) return done; // slowed down or the server is busy: try again later
    let results: ItemResult[];
    try {
      results = ((await res.json()) as { results: ItemResult[] }).results;
    } catch {
      return done;
    }
    const { drop, keep } = readResults(batch, results);
    for (const id of drop) await d.delete("queue", id);
    for (const k of keep) {
      const entry = (await d.get("queue", k.itemId)) as Waiting | undefined;
      if (entry) await d.put("queue", { ...entry, answer: k.answer }, k.itemId);
    }
    done += drop.length + keep.length;
  }
  return done;
}

/** A teacher has seen what was not applied: take those off the phone. */
export async function clearNotApplied(): Promise<void> {
  const d = await db();
  for (const e of await waiting()) if (e.answer) await d.delete("queue", e.item.itemId);
}

// ---- when to send --------------------------------------------------------------------------

type Target = Pick<Window, "addEventListener" | "removeEventListener"> & { document?: Pick<Document, "addEventListener" | "removeEventListener" | "visibilityState"> };

/**
 * Send at start, when the phone comes back online, and when the app is shown again.
 * The sign-in screen, a wipe, a sign-out and a different person signing in call
 * `sendWaiting` themselves. Returns a function that stops it.
 */
export function sendWhenPossible(send: () => unknown = () => sendWaiting(), target: Target = window): () => void {
  const go = () => { void send(); };
  const shown = () => { if (target.document?.visibilityState !== "hidden") go(); };
  target.addEventListener("online", go);
  target.document?.addEventListener("visibilitychange", shown);
  go();
  return () => {
    target.removeEventListener("online", go);
    target.document?.removeEventListener("visibilitychange", shown);
  };
}
