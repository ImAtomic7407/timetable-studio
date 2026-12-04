// Library hours a student has been given, counted per month. Hours not done
// carry into the next month; time done beyond what is owed is not kept as
// credit. All amounts are minutes. Months are "YYYY-MM", days "YYYY-MM-DD".

export type LibraryMonth = { month: string; carried: number; given: number; owed: number; done: number; left: number };
export type LibraryGrantIn = { month: string; minutes: number };
export type LibraryVisitIn = { state: string; minutes: number | null };

export const monthOf = (day: string): string => day.slice(0, 7);

export function nextMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "2026-12" → "December". */
export const monthName = (month: string): string => MONTHS[Number(month.slice(5, 7)) - 1] ?? month;

/** "1 h", "50 m", "1 h 35 m" (the sign is left to the words around it). */
export function durationText(minutes: number): string {
  const h = Math.floor(Math.abs(minutes) / 60);
  const m = Math.abs(minutes) % 60;
  return [h ? `${h} h` : "", m || !h ? `${m} m` : ""].filter(Boolean).join(" ");
}

/** Every month from the first one with hours given up to `upTo`, oldest first. */
export function monthsFrom(grants: LibraryGrantIn[], doneByMonth: Record<string, number>, upTo: string): LibraryMonth[] {
  if (!grants.length) return [];
  const givenBy = new Map<string, number>();
  for (const g of grants) givenBy.set(g.month, (givenBy.get(g.month) ?? 0) + g.minutes);
  const first = [...givenBy.keys()].sort()[0];
  const out: LibraryMonth[] = [];
  let carried = 0;
  for (let month = first; month <= upTo; month = nextMonth(month)) {
    const given = givenBy.get(month) ?? 0;
    const owed = Math.max(0, carried + given);
    const done = doneByMonth[month] ?? 0;
    const left = Math.max(0, owed - done);
    out.push({ month, carried, given, owed, done, left });
    carried = left;
  }
  return out;
}

/** Days still open this month (today included, Sundays out) and the minutes a day that clears `left`. */
export function pace(left: number, today: string): { daysLeft: number; perDay: number } {
  const [y, m, d] = today.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  let daysLeft = 0;
  for (let day = d; day <= last; day++) if (new Date(Date.UTC(y, m - 1, day)).getUTCDay() !== 0) daysLeft++;
  if (left <= 0) return { daysLeft, perDay: 0 };
  if (daysLeft === 0) return { daysLeft, perDay: left };
  return { daysLeft, perDay: Math.ceil(left / daysLeft / 5) * 5 };
}

/** Minutes that count for one day: the librarian's correction if there is one, else finished visits. */
export function dayTotal(visits: LibraryVisitIn[], fix?: { minutes: number } | null): number {
  if (fix) return fix.minutes;
  return visits.reduce((sum, v) => sum + (v.state === "OUT" ? v.minutes ?? 0 : 0), 0);
}
