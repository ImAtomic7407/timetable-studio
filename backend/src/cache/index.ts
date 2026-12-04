import { AsyncLocalStorage } from "node:async_hooks";
import { CacheStore, sizeOf, ANY_TABLE, type StoreStats } from "./store.js";

/**
 * The process's read cache (`CACHE_MAX_MB`, default 100; 0 switches it off).
 *
 *   const list = await cached("timetables:list:all", () => prisma.timetable.findMany(…));
 *
 * How it stays right, in order of how much it is trusted:
 * 1. **Tables, found by watching.** While `load` runs, every Prisma read it
 *    makes is noted (with the related tables its include/where names), and the
 *    entry is filed under those tables. Nobody lists them by hand.
 * 2. **Every write clears.** The Prisma layer (`db/client.ts`) calls
 *    `noteWrite` for each write, nested writes and delete cascades included;
 *    raw SQL that is not a plain SELECT clears everything.
 * 3. **After the commit, again.** A write inside a transaction is seen before
 *    it commits, so a read in that gap could cache the old rows. The tables
 *    are cleared once more when the request ends, 2 s later, and 65 s later
 *    (past the longest transaction in the code, 60 s).
 * 4. **A load that overlapped a write is not kept** (its result is still
 *    returned, as fresh as a direct read).
 * 5. **Time limit** (10 min unless the caller says less) for writes this
 *    process never sees: another process, a script, psql. After a database
 *    restore, restart the server.
 *
 * Rules for callers: cache only plain data (no class instances, no functions);
 * put the viewer's id in the key whenever the answer depends on who asks, and do
 * permission checks outside `load` (or in the key); never mutate what comes back
 * (it is frozen). Answers that were `null`/`undefined` and loads that saw no table
 * at all are not kept.
 */

const MB = 1024 * 1024;
const configured = Number(process.env.CACHE_MAX_MB ?? 100);
const MAX_BYTES = Number.isFinite(configured) && configured > 0 ? Math.floor(configured * MB) : 0;
const DEFAULT_TTL_MS = 10 * 60_000;
/** Second and third clearing after a write: soon after a short transaction, and past the longest one (60 s). */
const LATE_MS = [2_000, 65_000];

const store = new CacheStore(MAX_BYTES);

/** The tables the load running now has read (and whether it used raw SQL). */
const capture = new AsyncLocalStorage<Set<string>>();

let writeSeq = 0;
/** table → the write number that last touched it; ANY_TABLE = a clear-all. */
const lastWrite = new Map<string, number>();
const inflight = new Map<string, { seq: number; promise: Promise<unknown> }>();
const extra = { skippedStale: 0, skippedNoTables: 0, loads: 0, joined: 0, lateClears: 0 };

export type CacheOptions = { ttlMs?: number };

/** True when the cache is switched on. */
export const cacheOn = () => MAX_BYTES > 0;

/**
 * The value for `key`: from memory when held and fresh, else from `load`
 * (one load shared by everyone asking at the same moment).
 */
export async function cached<T>(key: string, load: () => Promise<T>, opts: CacheOptions = {}): Promise<T> {
  const outer = capture.getStore();
  if (!cacheOn()) return load();

  const hit = store.get(key, Date.now());
  if (hit) {
    // A cached value used inside another cached load: the outer entry depends on the same tables.
    if (outer) for (const t of hit.tags) outer.add(t);
    return hit.value as T;
  }

  const running = inflight.get(key);
  if (running && running.seq === writeSeq) {
    extra.joined++;
    const value = (await running.promise) as T;
    const h = store.get(key, Date.now());
    if (outer) for (const t of h?.tags ?? [ANY_TABLE]) outer.add(t);
    return value;
  }

  const seq = writeSeq;
  const tables = new Set<string>();
  // Awaited inside the capture: a Prisma query only runs when awaited, so a load that
  // returns `prisma.x.findMany()` unawaited would otherwise run outside it and note nothing.
  const promise = capture.run(tables, async () => await load()).then((value) => {
    extra.loads++;
    if (outer) for (const t of tables) outer.add(t);
    keep(key, value, tables, seq, opts);
    return deepFreeze(value);
  });
  inflight.set(key, { seq, promise });
  try {
    return (await promise) as T;
  } finally {
    if (inflight.get(key)?.promise === promise) inflight.delete(key);
  }
}

function keep(key: string, value: unknown, tables: Set<string>, seq: number, opts: CacheOptions) {
  if (value === null || value === undefined) return;
  if (!tables.size) { extra.skippedNoTables++; return; }
  const touched = (lastWrite.get(ANY_TABLE) ?? 0) > seq
    || (tables.has(ANY_TABLE) && writeSeq > seq)
    || [...tables].some((t) => (lastWrite.get(t) ?? 0) > seq);
  if (touched) { extra.skippedStale++; return; }
  const ttl = Math.min(opts.ttlMs ?? DEFAULT_TTL_MS, DEFAULT_TTL_MS);
  // The key counts too (it may carry what a visitor typed), plus a little for the entry itself.
  store.set(key, value, sizeOf(value) + 2 * key.length + 96, [...tables], Date.now() + ttl);
}

// ------------------------------------------------------------- the Prisma side

/** A read was made; if a cached load is running, it depends on these tables. */
export function noteRead(tables: Iterable<string>) {
  const into = capture.getStore();
  if (into) for (const t of tables) into.add(t);
}

/** A raw SELECT inside a cached load: any write may change it. */
export function noteRawRead() {
  capture.getStore()?.add(ANY_TABLE);
}

/** Request scopes (from the logger) → the tables written during them, cleared again when they end. */
const writtenIn = new WeakMap<object, Set<string>>();
const late = LATE_MS.map(() => ({ tables: new Set<string>(), all: false, timer: null as NodeJS.Timeout | null }));

/** A write was made to these tables (`"all"` for raw SQL): clear now, and again later (see 3 above). */
export function noteWrite(tables: Iterable<string> | "all", request?: object) {
  if (!cacheOn()) return;
  clearTables(tables);
  const list = tables === "all" ? null : [...tables];
  if (request) {
    let s = writtenIn.get(request);
    if (!s) writtenIn.set(request, (s = new Set()));
    if (list) for (const t of list) s.add(t); else s.add(ANY_TABLE);
  }
  LATE_MS.forEach((ms, i) => {
    const slot = late[i];
    if (list) for (const t of list) slot.tables.add(t); else slot.all = true;
    if (slot.timer) return;
    slot.timer = setTimeout(() => {
      const all = slot.all, ts = [...slot.tables];
      slot.tables.clear(); slot.all = false; slot.timer = null;
      extra.lateClears++;
      clearTables(all ? "all" : ts);
    }, ms);
    slot.timer.unref?.();
  });
}

/** The request is over (its transactions are committed or rolled back): clear what it wrote once more. */
export function settleRequest(request: object | undefined) {
  if (!request) return;
  const s = writtenIn.get(request);
  if (!s) return;
  writtenIn.delete(request);
  clearTables(s.has(ANY_TABLE) ? "all" : s);
}

function clearTables(tables: Iterable<string> | "all") {
  const seq = ++writeSeq;
  if (tables === "all") {
    lastWrite.set(ANY_TABLE, seq);
    store.clear();
    return;
  }
  const list = [...tables];
  for (const t of list) lastWrite.set(t, seq);
  store.invalidate(list);
}

// ------------------------------------------------------------------- upkeep

/** Drop everything (tests, and after a restore if the server keeps running). */
export function clearCache() {
  clearTables("all");
}

export type CacheStats = StoreStats & typeof extra & { on: boolean; byArea: Record<string, { entries: number; bytes: number }> };

/** Counts only: never keys (they hold ids) or values. */
export function cacheStats(): CacheStats {
  const byArea: Record<string, { entries: number; bytes: number }> = {};
  for (const e of store.entries()) {
    const area = e.key.split(":")[0];
    const a = (byArea[area] ??= { entries: 0, bytes: 0 });
    a.entries++;
    a.bytes += e.bytes;
  }
  return { on: cacheOn(), ...store.stats(), ...extra, byArea };
}

// Expired entries leave memory within a minute even if nobody asks for them.
if (cacheOn()) setInterval(() => store.sweep(Date.now()), 60_000).unref?.();

function deepFreeze<T>(v: T): T {
  if (!v || typeof v !== "object" || Object.isFrozen(v) || ArrayBuffer.isView(v)) return v;
  Object.freeze(v);
  for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
  return v;
}

/** For tests: the store itself. */
export const _store = store;
