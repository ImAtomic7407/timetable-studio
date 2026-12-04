/**
 * A student's class marks counted week by week (Monday to Sunday) and month
 * by month, newest first. Used by the student's own Attendance page and the
 * office's student profile; plain dates only, so the time zone never moves a
 * class into the next week.
 */

export type Span = { from: string; to: string; present: number; total: number };
export type Mark = { date: string; present: boolean };

/** Weeks and months a student page shows at most. */
export const WEEKS_SHOWN = 26;
export const MONTHS_SHOWN = 12;

const utc = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const plus = (day: string, n: number) => {
  const d = utc(day);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
};

/** The Monday of the week a day falls in. */
export const mondayOf = (day: string) => plus(day, -((utc(day).getUTCDay() + 6) % 7));

/** The first and last day of the month a day falls in. */
export function monthOf(day: string) {
  const d = utc(day);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
  return { from: `${day.slice(0, 7)}-01`, to: iso(last) };
}

/** Marks counted per week or per month, newest first; spans with no class are left out. */
export function spans(marks: Mark[], by: "week" | "month", keep = by === "week" ? WEEKS_SHOWN : MONTHS_SHOWN): Span[] {
  const out = new Map<string, Span>();
  for (const m of marks) {
    const r = by === "week" ? { from: mondayOf(m.date), to: plus(mondayOf(m.date), 6) } : monthOf(m.date);
    const s = out.get(r.from) ?? out.set(r.from, { ...r, present: 0, total: 0 }).get(r.from)!;
    s.total++;
    if (m.present) s.present++;
  }
  return [...out.values()].sort((a, b) => b.from.localeCompare(a.from)).slice(0, keep);
}
