/**
 * The one small line on Settings (phone app only) that says how fresh the phone's copy is
 * and whether marks made on it are still waiting. Nothing else on any screen mentions it.
 */

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const two = (n: number) => String(n).padStart(2, "0");

/** 13:02 today, else Thu 19 Nov 13:02. */
export function whenText(at: Date, now: Date): string {
  const time = `${two(at.getHours())}:${two(at.getMinutes())}`;
  const sameDay = at.getFullYear() === now.getFullYear() && at.getMonth() === now.getMonth() && at.getDate() === now.getDate();
  return sameDay ? time : `${DAYS[at.getDay()]} ${at.getDate()} ${MONTHS[at.getMonth()]} ${time}`;
}

export type ChangesLine = { text: string; notAccepted: string | null };

/** What the row says. Waiting changes come first; no time yet → nothing about freshness. */
export function changesLine(s: { toSend: number; notApplied: number; lastUpdated: Date | null; now: Date }): ChangesLine | null {
  const notAccepted = s.notApplied > 0
    ? `${s.notApplied} ${s.notApplied === 1 ? "change was" : "changes were"} not accepted`
    : null;
  if (s.toSend > 0) return { text: `${s.toSend} ${s.toSend === 1 ? "change" : "changes"} waiting to send`, notAccepted };
  if (s.lastUpdated) return { text: `Up to date · ${whenText(s.lastUpdated, s.now)}`, notAccepted };
  return notAccepted ? { text: "", notAccepted } : null;
}
