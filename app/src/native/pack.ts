import { apiRawGet } from "../data/api/apiClient";
import { isAway } from "./reach";
import { keepsCopy } from "./platform";
import { mapPath, type Kind } from "./packMap";
import { db } from "./store";
import { openKey, seal, unseal } from "./vault";
import { syncPhotos } from "./photos";
import { fileIds, pruneKept } from "./keptFiles";

/**
 * The person's data pack on the phone (spec 7.3): the server's parts, each kept
 * sealed (vault.ts) in the "pack" store. A part is fetched again only when its
 * version changed. In a normal browser nothing is ever stored.
 */

const INDEX = "_index";
type Index = { kind: Kind; parts: Record<string, string>; updatedAt: string };
type Sealed = { iv: Uint8Array; ct: ArrayBuffer };

/** Parts read this window, so a screen asking again does not unseal again. Dropped when the window closes or a refresh ran. */
let memo: { key: CryptoKey; parts: Map<string, unknown>; index: Index | null } | null = null;

async function usableMemo() {
  const key = await openKey();
  if (!key) { memo = null; return null; }
  if (!memo || memo.key !== key) memo = { key, parts: new Map(), index: null };
  return memo;
}

async function readIndex(): Promise<Index | null> {
  const m = await usableMemo();
  if (!m) return null;
  if (m.index) return m.index;
  const rec = (await (await db()).get("pack", INDEX)) as Sealed | undefined;
  if (!rec) return null;
  try {
    m.index = (await unseal(rec)) as Index;
    return m.index;
  } catch {
    return null;
  }
}

/** One kept part, or `undefined` when the phone has none (or is locked, or this is a browser). */
export async function packPart<T>(name: string): Promise<T | undefined> {
  if (!keepsCopy()) return undefined;
  const m = await usableMemo();
  if (!m) return undefined;
  if (m.parts.has(name)) return m.parts.get(name) as T;
  const rec = (await (await db()).get("pack", name)) as Sealed | undefined;
  if (!rec) return undefined;
  try {
    const v = await unseal(rec);
    m.parts.set(name, v);
    return v as T;
  } catch {
    return undefined;
  }
}

/** When the pack last got something new from the server. */
export async function lastUpdated(): Promise<Date | null> {
  if (!keepsCopy()) return null;
  const i = await readIndex();
  return i ? new Date(i.updatedAt) : null;
}

/** What the phone kept for a screen's read (a path like "/api/student/home"), or `undefined` when it kept nothing for it. */
export async function answerFromPack(path: string): Promise<unknown | undefined> {
  if (!keepsCopy()) return undefined;
  const index = await readIndex();
  if (!index) return undefined;
  // First pass names the parts the path needs, then they are read, then the real answer is cut.
  const wanted = new Set<string>();
  mapPath(index.kind, path, (n) => { wanted.add(n); return undefined; });
  const have = new Map<string, unknown>();
  for (const n of wanted) have.set(n, await packPart(n));
  return mapPath(index.kind, path, (n) => have.get(n));
}

/**
 * Show what the phone kept straight away, then let the real answer replace it.
 * Call the returned function when the real answer has arrived: a late kept answer is then ignored.
 */
export function paintFirst<T>(path: string, set: (v: T) => void): () => void {
  let fresh = false;
  if (keepsCopy()) {
    void answerFromPack(path).then((v) => { if (!fresh && v !== undefined) set(v as T); }, () => {});
  }
  return () => { fresh = true; };
}

let running: Promise<string[] | null> | null = null;

/**
 * Look at the server's index and fetch only the parts whose version changed.
 * Does nothing in a browser, while the server is away, or while the phone is locked.
 * Resolves with the names of the parts that changed (null: nothing was done).
 */
export function refreshPack(): Promise<string[] | null> {
  if (!keepsCopy() || isAway()) return Promise.resolve(null);
  running ??= run().finally(() => { running = null; });
  return running;
}

async function run(): Promise<string[] | null> {
  const m = await usableMemo();
  if (!m) return null;
  let res: Response;
  try {
    res = await apiRawGet("/api/pack");
  } catch {
    return null;
  }
  if (!res.ok) return null;
  const fresh = (await res.json()) as { kind: Kind; parts: Record<string, string> };
  const old = await readIndex();
  const sameKind = old?.kind === fresh.kind;
  const have = sameKind ? old!.parts : {};
  const store = await db();
  const kept: Record<string, string> = { ...have };
  const changed: string[] = [];
  for (const [name, version] of Object.entries(fresh.parts)) {
    if (have[name] === version) continue;
    let part: Response;
    try {
      part = await apiRawGet(`/api/pack/${encodeURIComponent(name)}`);
    } catch {
      continue;
    }
    if (!part.ok) continue;
    await store.put("pack", await seal(await part.json()), name);
    m.parts.delete(name);
    kept[name] = version;
    changed.push(name);
  }
  for (const name of Object.keys(kept)) {
    if (!(name in fresh.parts)) { await store.delete("pack", name); m.parts.delete(name); delete kept[name]; }
  }
  const index: Index = { kind: fresh.kind, parts: kept, updatedAt: new Date().toISOString() };
  await store.put("pack", await seal(index), INDEX);
  m.index = index;
  if (fresh.kind === "teacher" && changed.includes("classes")) void syncPhotos();
  if (fresh.kind === "student" && (kept.material || kept.homework)) {
    await pruneKept([...fileIds(await packPart("material")), ...fileIds(await packPart("homework"))]).catch(() => {});
  }
  return changed;
}
