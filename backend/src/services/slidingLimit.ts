import { ServiceError } from "./errors.js";

/**
 * A small in-memory limit on how often one account may do something, counted
 * over one or more time windows ("10 in 10 minutes and 60 a day"). Like the
 * notice board's post limit it lives in the server's memory: a restart forgets it.
 */
export class TooManyError extends ServiceError {
  constructor(message: string) {
    super(message, 429, "too_many_posts");
  }
}

export type Window = { ms: number; max: number };

export function slidingLimit(windows: Window[], message: string) {
  const longest = Math.max(...windows.map((w) => w.ms));
  const seen = new Map<string, number[]>();
  return {
    /** Counts one use by `key`, or throws a 429 with a plain sentence. */
    check(key: string, now = Date.now()) {
      const recent = (seen.get(key) ?? []).filter((t) => t > now - longest);
      for (const w of windows) {
        if (recent.filter((t) => t > now - w.ms).length >= w.max) {
          seen.set(key, recent);
          throw new TooManyError(message);
        }
      }
      recent.push(now);
      seen.set(key, recent);
      // Keep the map small: forget accounts that have been quiet for the longest window.
      if (seen.size > 2000) for (const [k, v] of seen) if (!v.some((t) => t > now - longest)) seen.delete(k);
    },
    /** Tests only. */
    reset() {
      seen.clear();
    },
  };
}
