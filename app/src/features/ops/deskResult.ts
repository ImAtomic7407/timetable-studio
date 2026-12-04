import { clock, type ScanResult, type TeacherStatus } from "./attendanceApi";

/** What a new mark says: on time, late by how much, or half day, with the time. */
export function arrivalLine(status: TeacherStatus, minutesLate: number, arrivedAt: string | null) {
  const at = clock(arrivedAt);
  if (status === "on_time") return `On time · ${at}`;
  if (status === "late") return `Late ${minutesLate} min · ${at}`;
  if (status === "half_day") return `Half day · ${at}`;
  if (status === "on_leave") return "On leave today";
  return "Not in yet";
}

/** The line under the name after a card or face at the desk. */
export function scanLine(r: ScanResult): string {
  if (r.outcome === "test") return "Recognised. Test only: nothing was saved.";
  if (r.outcome === "already") return `Already marked at ${clock(r.arrivedAt)}`;
  return arrivalLine(r.status, r.minutesLate, r.arrivedAt);
}
