/**
 * The in-memory cache store: a byte budget, hot entries kept longer than cold
 * ones, a time limit on every entry, and table tags for clearing.
 *
 * Eviction is a segmented LRU (the main region of Caffeine's W-TinyLFU, without
 * the sketch): a new entry starts on *probation*; read again while there, it
 * moves to the *protected* part (up to 80 % of the budget). When the budget is
 * full the least recently used probation entry goes first, so a one-off burst of
 * reads (an export, a crawl) cannot push out what people read every minute.
 *
 * Freshness is not decided here: each entry carries the tables it was built
 * from (`tags`), and whoever sees a write calls `invalidate(tables)`. The tag
 * "*" means "built from raw SQL, any write may change it". The time limit is
 * only the safety net for a write this process never saw (a script, psql).
 *
 * Pure: no database, no timers, no clock of its own (callers pass `now`).
 */

export type EntryInfo = { key: string; bytes: number; tags: string[]; expiresAt: number; hits: number };

type Entry = EntryInfo & { value: unknown; protectedPart: boolean };

export type StoreStats = {
  entries: number;
  bytes: number;
  maxBytes: number;
  hits: number;
  misses: number;
  stored: number;
  evicted: number;
  expired: number;
  invalidated: number;
  tooLarge: number;
};

export const ANY_TABLE = "*";

export class CacheStore {
  private probation = new Map<string, Entry>();
  private protectedMap = new Map<string, Entry>();
  private byTag = new Map<string, Set<string>>();
  private bytes = 0;
  private protectedBytes = 0;
  private counts = { hits: 0, misses: 0, stored: 0, evicted: 0, expired: 0, invalidated: 0, tooLarge: 0 };

  constructor(
    readonly maxBytes: number,
    /** Share of the budget the protected (hot) part may hold. */
    private readonly protectedShare = 0.8,
    /** One entry may take at most this share of the budget, so one big value cannot empty the cache. */
    private readonly maxEntryShare = 1 / 8,
  ) {}

  /** The value, or `undefined` on a miss (expired entries count as misses and are dropped). */
  get(key: string, now: number): { value: unknown; tags: string[] } | undefined {
    let e = this.protectedMap.get(key);
    if (e) {
      if (e.expiresAt <= now) return this.expire(e);
      this.protectedMap.delete(key);
      this.protectedMap.set(key, e); // most recently used
    } else {
      e = this.probation.get(key);
      if (!e) { this.counts.misses++; return undefined; }
      if (e.expiresAt <= now) return this.expire(e);
      // Read twice: it is hot. Promote, and demote the coldest protected ones if that part is full.
      this.probation.delete(key);
      e.protectedPart = true;
      this.protectedMap.set(key, e);
      this.protectedBytes += e.bytes;
      this.demoteOverflow();
    }
    e.hits++;
    this.counts.hits++;
    return { value: e.value, tags: e.tags };
  }

  /** Store a value. Returns false when it is larger than one entry may be (nothing stored). */
  set(key: string, value: unknown, bytes: number, tags: string[], expiresAt: number): boolean {
    if (this.maxBytes <= 0) return false;
    this.delete(key);
    if (bytes > this.maxBytes * this.maxEntryShare) { this.counts.tooLarge++; return false; }
    const e: Entry = { key, value, bytes, tags: [...new Set(tags)], expiresAt, hits: 0, protectedPart: false };
    this.probation.set(key, e);
    this.bytes += bytes;
    for (const t of e.tags) {
      let s = this.byTag.get(t);
      if (!s) this.byTag.set(t, (s = new Set()));
      s.add(key);
    }
    this.counts.stored++;
    this.evictOverBudget();
    return true;
  }

  /**
   * Drop every entry built from any of these tables, and every entry built from
   * raw SQL (tag "*"). Returns how many went.
   */
  invalidate(tables: Iterable<string>): number {
    let n = 0;
    for (const t of [...tables, ANY_TABLE]) {
      const keys = this.byTag.get(t);
      if (!keys) continue;
      for (const k of [...keys]) if (this.delete(k)) n++;
    }
    this.counts.invalidated += n;
    return n;
  }

  /** Drop everything (a raw write, a restore, a test). */
  clear(): number {
    const n = this.probation.size + this.protectedMap.size;
    this.probation.clear();
    this.protectedMap.clear();
    this.byTag.clear();
    this.bytes = 0;
    this.protectedBytes = 0;
    this.counts.invalidated += n;
    return n;
  }

  /** Drop entries past their time. Returns how many went. */
  sweep(now: number): number {
    let n = 0;
    for (const m of [this.probation, this.protectedMap]) {
      for (const e of [...m.values()]) if (e.expiresAt <= now) { this.delete(e.key); n++; }
    }
    this.counts.expired += n;
    return n;
  }

  has(key: string): boolean {
    return this.probation.has(key) || this.protectedMap.has(key);
  }

  /** What is held, for tests and the developer's stats (no values). */
  entries(): EntryInfo[] {
    return [...this.probation.values(), ...this.protectedMap.values()].map(({ key, bytes, tags, expiresAt, hits }) => ({ key, bytes, tags, expiresAt, hits }));
  }

  isProtected(key: string): boolean {
    return this.protectedMap.has(key);
  }

  stats(): StoreStats {
    return { entries: this.probation.size + this.protectedMap.size, bytes: this.bytes, maxBytes: this.maxBytes, ...this.counts };
  }

  // ------------------------------------------------------------------ inner

  private expire(e: Entry): undefined {
    this.delete(e.key);
    this.counts.expired++;
    this.counts.misses++;
    return undefined;
  }

  private delete(key: string): boolean {
    const e = this.probation.get(key) ?? this.protectedMap.get(key);
    if (!e) return false;
    if (e.protectedPart) { this.protectedMap.delete(key); this.protectedBytes -= e.bytes; }
    else this.probation.delete(key);
    this.bytes -= e.bytes;
    for (const t of e.tags) {
      const s = this.byTag.get(t);
      if (!s) continue;
      s.delete(key);
      if (!s.size) this.byTag.delete(t);
    }
    return true;
  }

  private demoteOverflow() {
    const cap = this.maxBytes * this.protectedShare;
    while (this.protectedBytes > cap && this.protectedMap.size) {
      const [k, e] = this.protectedMap.entries().next().value as [string, Entry];
      this.protectedMap.delete(k);
      this.protectedBytes -= e.bytes;
      e.protectedPart = false;
      this.probation.set(k, e); // back on probation, as the most recent there
    }
  }

  private evictOverBudget() {
    while (this.bytes > this.maxBytes) {
      const from = this.probation.size ? this.probation : this.protectedMap;
      const first = from.keys().next();
      if (first.done) break;
      this.delete(first.value);
      this.counts.evicted++;
    }
  }
}

/**
 * About how many bytes a plain value takes on the heap: a walk, not exact, on
 * the generous side (strings as two bytes a character, every object and array
 * with its header). Good enough to keep the whole cache near its budget.
 */
export function sizeOf(value: unknown): number {
  const seen = new Set<object>();
  let total = 0;
  const stack: unknown[] = [value];
  while (stack.length) {
    const v = stack.pop();
    switch (typeof v) {
      case "string": total += 16 + v.length * 2; break;
      case "number": total += 8; break;
      case "boolean": total += 4; break;
      case "bigint": total += 16; break;
      case "object": {
        if (v === null) { total += 4; break; }
        if (seen.has(v)) break;
        seen.add(v);
        if (v instanceof Date) { total += 48; break; }
        if (ArrayBuffer.isView(v)) { total += 64 + v.byteLength; break; }
        if (Array.isArray(v)) { total += 32 + v.length * 8; for (const x of v) stack.push(x); break; }
        if (v instanceof Map) { total += 64; for (const [k, x] of v) stack.push(k, x); break; }
        if (v instanceof Set) { total += 64; for (const x of v) stack.push(x); break; }
        total += 40;
        for (const k of Object.keys(v)) { total += 16 + k.length * 2; stack.push((v as Record<string, unknown>)[k]); }
        break;
      }
      default: total += 8;
    }
  }
  return total;
}
