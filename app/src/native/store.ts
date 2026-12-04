import { openDB, type IDBPDatabase } from "idb";

/**
 * The phone's own database ("dmu"). Everything in it about a person is sealed
 * (vault.ts); only the vault's wrapped key, salt and counters sit open.
 *   vault  one record: who owns this phone and the wrapped data key
 *   pack   the person's data parts   photos  small pictures   queue  things to send   meta  small facts
 *   files  material files a student opened   outbox  a teacher's uploads waiting to go up
 */
export const STORES = ["vault", "pack", "photos", "queue", "meta", "files", "outbox"] as const;
export type StoreName = (typeof STORES)[number];

let opening: Promise<IDBPDatabase> | null = null;

export function db(): Promise<IDBPDatabase> {
  opening ??= openDB("dmu", 2, {
    upgrade(d) {
      for (const s of STORES) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s);
    },
  });
  return opening;
}

/** Empty every store (one person per phone). */
export async function clearAll(): Promise<void> {
  const d = await db();
  const tx = d.transaction([...STORES], "readwrite");
  await Promise.all([...STORES.map((s) => tx.objectStore(s).clear()), tx.done]);
}

/**
 * Empty what belongs to the person but keep the waiting marks and the notes they need to be sent later
 * (each mark is signed, so it goes with no sign-in). Outbox uploads need the owner's session, so they go too.
 */
export async function clearPerson(): Promise<void> {
  const d = await db();
  const names = ["vault", "pack", "photos", "files", "outbox"] as const;
  const tx = d.transaction([...names], "readwrite");
  await Promise.all([...names.map((s) => tx.objectStore(s).clear()), tx.done]);
}

/** For tests: close and forget the connection. */
export async function closeDb(): Promise<void> {
  if (!opening) return;
  (await opening).close();
  opening = null;
}
