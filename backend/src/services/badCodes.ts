/**
 * Wrong cards scanned by one person: more than `max` within `windowMs` and the
 * scanner is slowed down (a copied card being tried, or someone guessing).
 * Kept in memory per desk (class registers, the library), one backend process.
 */
export function badCodeCounter(max = 10, windowMs = 10 * 60 * 1000) {
  const seen = new Map<string, number[]>();
  return {
    tooMany(userId: string, now: number): boolean {
      const recent = (seen.get(userId) ?? []).filter((t) => now - t < windowMs);
      seen.set(userId, recent);
      return recent.length >= max;
    },
    note(userId: string, now: number) {
      seen.set(userId, [...(seen.get(userId) ?? []), now]);
    },
    reset() {
      seen.clear();
    },
  };
}
