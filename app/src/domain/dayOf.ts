/**
 * The day (YYYY-MM-DD) a server moment falls on, on the reader's own clock.
 * Never cut the first 10 letters of a moment: that is the UTC day, which in India
 * is still yesterday until 05:30 in the morning.
 */
export function dayOf(at: string): string {
  const t = new Date(at);
  const m = String(t.getMonth() + 1).padStart(2, "0");
  const d = String(t.getDate()).padStart(2, "0");
  return `${t.getFullYear()}-${m}-${d}`;
}
