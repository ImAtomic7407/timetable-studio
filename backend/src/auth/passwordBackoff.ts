/**
 * Wrong passwords for one account make the next try wait a little longer each
 * time, never more than five minutes (owner, 2026-10-23: "it should slowly
 * increase to 5 min at max"). The first FREE_TRIES wrong passwords cost
 * nothing; after that the wait doubles from FIRST_WAIT_MS up to MAX_WAIT_MS.
 *
 * Kept per username in this process only. A right password clears the count,
 * and so do QUIET_MS without a wrong one, so a forgotten password months ago
 * never counts against today. While an account waits, its password is not even
 * checked, so a guesser learns nothing and the wait cannot be skipped.
 */
export const FREE_TRIES = 5;
export const FIRST_WAIT_MS = 15 * 1000;
export const MAX_WAIT_MS = 5 * 60 * 1000;
export const QUIET_MS = 15 * 60 * 1000;
/** Past this many accounts, the quiet ones are forgotten, so made-up usernames cannot fill the memory. */
const MAX_KEYS = 10_000;

type Entry = { wrong: number; lastWrongAt: number; waitUntil: number };

/** The wait after the given number of wrong passwords in a row (0 while still free). */
export function waitAfter(wrong: number): number {
  if (wrong < FREE_TRIES) return 0;
  return Math.min(MAX_WAIT_MS, FIRST_WAIT_MS * 2 ** (wrong - FREE_TRIES));
}

export function passwordBackoff(now: () => number = Date.now) {
  const entries = new Map<string, Entry>();

  const live = (key: string): Entry | undefined => {
    const e = entries.get(key);
    if (e && now() - e.lastWrongAt >= QUIET_MS && now() >= e.waitUntil) {
      entries.delete(key);
      return undefined;
    }
    return e;
  };

  return {
    /** Milliseconds this account must still wait before its password is checked (0 = go ahead). */
    waitLeft(key: string): number {
      const e = live(key);
      return e ? Math.max(0, e.waitUntil - now()) : 0;
    },
    /** A wrong password: count it and start the next wait. */
    wrong(key: string): void {
      const t = now();
      if (entries.size > MAX_KEYS) {
        for (const [k, e] of entries) if (t - e.lastWrongAt >= QUIET_MS && t >= e.waitUntil) entries.delete(k);
      }
      const e = live(key) ?? { wrong: 0, lastWrongAt: t, waitUntil: 0 };
      e.wrong += 1;
      e.lastWrongAt = t;
      e.waitUntil = t + waitAfter(e.wrong);
      entries.set(key, e);
    },
    /** The right password: start again from nothing. */
    right(key: string): void {
      entries.delete(key);
    },
    clear(): void {
      entries.clear();
    },
  };
}

/** "15 seconds", "2 minutes", "1 minute 30 seconds". */
export function describeWait(ms: number): string {
  const s = Math.max(1, Math.ceil(ms / 1000));
  const m = Math.floor(s / 60);
  const r = s % 60;
  const part = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (!m) return part(r, "second");
  return r ? `${part(m, "minute")} ${part(r, "second")}` : part(m, "minute");
}
