// When the Mark attendance button on a class can scan. The numbers match the server
// (backend/src/services/classAttendance.ts: EARLY_MINUTES, SCAN_LATE_MINUTES).
export const EARLY_MINUTES = 5;
export const SCAN_LATE_MINUTES = 10;

export type MarkState = "soon" | "open" | "closed" | "hidden";

const two = (n: number) => String(n).padStart(2, "0");
const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};
const clock = (mins: number) => `${two(Math.floor(mins / 60) % 24)}:${two(mins % 60)}`;
const localDate = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

/**
 * soon: not yet (the button shows, switched off, with the time it opens);
 * open: codes can be scanned; closed: scanning is over, the register still opens to mark by hand;
 * hidden: not this teacher's class.
 */
export function markWindow(now: Date, date: string, start: string, end: string, ownClass: boolean): { state: MarkState; label: string } {
  const opens = minutes(start) - EARLY_MINUTES;
  const closes = minutes(end || start) + SCAN_LATE_MINUTES;
  if (!ownClass) return { state: "hidden", label: "" };
  const today = localDate(now);
  const at = now.getHours() * 60 + now.getMinutes();
  if (date > today || (date === today && at < opens)) return { state: "soon", label: `Opens at ${clock(opens)}` };
  if (date < today || at >= closes) return { state: "closed", label: `Closed at ${clock(closes)}` };
  return { state: "open", label: "Mark attendance" };
}

/**
 * Only a teacher who is in takes a class (the server decides, `awayFrom` in classAttendance.ts):
 * not marked in that day, on leave, or marked in only after the class ended.
 */
export type Away = "not_in" | "on_leave" | "came_after";

/** The switched-off Mark button's words. */
export const AWAY_LABEL: Record<Away, string> = {
  not_in: "Not marked in",
  on_leave: "On leave",
  came_after: "In after class",
};

/** The full sentence, word for word the server's. */
export const AWAY_TEXT: Record<Away, string> = {
  not_in: "You are not marked in today. Mark in at the attendance desk first.",
  on_leave: "You are on leave this day, so this class's attendance is closed to you.",
  came_after: "You were marked in after this class ended.",
};
