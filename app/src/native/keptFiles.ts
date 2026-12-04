import { ApiError, BackendUnreachableError } from "../data/api/apiClient";
import { keepsCopy } from "./platform";
import { db } from "./store";
import { openKey, sealBytes, unsealBytes, vaultOwner, type Sealed } from "./vault";

/**
 * Material and homework files a student opened, kept sealed so they open again when the college can't be
 * reached (spec 2026-11-22 §4.4). Store "files": `i:<id>` = what it is (open), `f:<id>` = the sealed bytes;
 * the id is the file's, and `<file id>:p` is a picture's small copy.
 * Only for a student's own vault while it is open; "View as" never comes here.
 */

export const KEPT_CAP_BYTES = 200 * 1024 * 1024;

type Info = { type: string; size: number; at: number };
const infoKey = (id: string) => `i:${id}`;
const bodyKey = (id: string) => `f:${id}`;

async function canKeep(): Promise<boolean> {
  if (!keepsCopy() || !(await openKey())) return false;
  return (await vaultOwner())?.kind === "student";
}

async function infos(): Promise<Map<string, Info>> {
  const store = await db();
  const out = new Map<string, Info>();
  for (const k of (await store.getAllKeys("files")) as string[]) {
    if (!k.startsWith("i:")) continue;
    const v = (await store.get("files", k)) as Info | undefined;
    if (v) out.set(k.slice(2), v);
  }
  return out;
}

async function drop(id: string): Promise<void> {
  const store = await db();
  await store.delete("files", infoKey(id));
  await store.delete("files", bodyKey(id));
}

/** Every kept file's size added up. */
export async function keptBytes(): Promise<number> {
  let n = 0;
  for (const i of (await infos()).values()) n += i.size;
  return n;
}

/** Keep one file sealed; the files opened longest ago go first to stay under the cap. A file bigger than the cap is not kept. */
export async function keepFile(id: string, blob: Blob, now: Date = new Date()): Promise<void> {
  if (!(await canKeep())) return;
  if (blob.size > KEPT_CAP_BYTES) return;
  const others = [...(await infos()).entries()].filter(([k]) => k !== id).sort((a, b) => a[1].at - b[1].at);
  let used = others.reduce((n, [, i]) => n + i.size, 0);
  for (const [old, i] of others) {
    if (used + blob.size <= KEPT_CAP_BYTES) break;
    await drop(old);
    used -= i.size;
  }
  const sealed = await sealBytes(await blob.arrayBuffer());
  const store = await db();
  await store.put("files", sealed, bodyKey(id));
  await store.put("files", { type: blob.type, size: blob.size, at: now.getTime() } satisfies Info, infoKey(id));
}

/** The kept copy, or null (none kept, locked, or not this phone's student). Marks it as just opened. */
export async function keptFile(id: string, now: Date = new Date()): Promise<Blob | null> {
  if (!(await canKeep())) return null;
  const store = await db();
  const info = (await store.get("files", infoKey(id))) as Info | undefined;
  const rec = (await store.get("files", bodyKey(id))) as Sealed | undefined;
  if (!info || !rec) return null;
  try {
    const data = await unsealBytes(rec);
    await store.put("files", { ...info, at: now.getTime() }, infoKey(id));
    return new Blob([data], { type: info.type });
  } catch {
    return null;
  }
}

/** Forget kept files whose material is no longer on the student's list. */
export async function pruneKept(liveIds: string[]): Promise<void> {
  const live = new Set(liveIds);
  for (const id of (await infos()).keys()) if (!live.has(id)) await drop(id);
}

const noAnswer = (e: unknown) =>
  e instanceof BackendUnreachableError || (e instanceof ApiError && [502, 503, 504].includes(e.status));

/** Open a file from the college and keep it; with no answer, open the kept copy. */
export async function withKeptFile(id: string, load: () => Promise<Blob>): Promise<Blob> {
  let blob: Blob;
  try {
    blob = await load();
  } catch (e) {
    if (noAnswer(e)) {
      const kept = await keptFile(id).catch(() => null);
      if (kept) return kept;
    }
    throw e;
  }
  await keepFile(id, blob).catch(() => { /* keeping is a bonus; the open itself worked */ });
  return blob;
}

/**
 * Every file in a student's "material" or "homework" pack part, found wherever a post lists its `files`:
 * the file's id, and `<id>:p` for the small copy of a picture that has one (kept under its own name).
 */
export function fileIds(part: unknown): string[] {
  const ids: string[] = [];
  const walk = (node: unknown, depth: number) => {
    if (!node || typeof node !== "object" || depth > 6) return;
    if (Array.isArray(node)) { for (const n of node) walk(n, depth + 1); return; }
    for (const [key, value] of Object.entries(node)) {
      if (key === "files" && Array.isArray(value)) {
        for (const f of value) {
          const id = (f as { id?: unknown } | null)?.id;
          if (typeof id !== "string") continue;
          ids.push(id);
          if ((f as { hasPreview?: unknown }).hasPreview === true) ids.push(`${id}:p`);
        }
      } else walk(value, depth + 1);
    }
  };
  walk(part, 0);
  return ids;
}
