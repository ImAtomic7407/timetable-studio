import type { Route } from "../store/store";

export type ThingLinkDef = { route: Route; label: string; hint: string; timetable: boolean };

/** Where a teacher's card leads, in this order; only the pages this person may open. */
const TEACHER: ThingLinkDef[] = [
  { route: "editor", label: "Their timetable", hint: "The week with only their classes", timetable: true },
  { route: "classes", label: "Their timetable", hint: "The week with only their classes", timetable: true },
  { route: "teachers", label: "Details", hint: "Name, subjects, hours a day", timetable: false },
  { route: "attendance", label: "Attendance", hint: "Who is in today", timetable: false },
  { route: "leave", label: "Leave", hint: "Requests and approved days", timetable: false },
  { route: "substitutions", label: "Cover", hint: "Classes others take for them", timetable: false },
  { route: "records", label: "Attendance records", hint: "Days in, late and absent", timetable: false },
  { route: "messages", label: "Messages", hint: "Write to staff", timetable: false },
];

export function teacherLinks(allowed: readonly Route[]): ThingLinkDef[] {
  const out = TEACHER.filter((l) => allowed.includes(l.route));
  // One "Their timetable": the editor when it opens, else the class timetables.
  return out.filter((l, i) => !(l.route === "classes" && out.slice(0, i).some((x) => x.route === "editor")));
}

export type PersonKind = "student" | "teacher";

/**
 * Whether a name shown on a page opens that person's card: a teacher on this timetable's list,
 * or a student when this sign-in may open the student list (the server checks students.read again).
 */
export function opensPerson(kind: PersonKind, id: string | null | undefined, teacherIds: { has(id: string): boolean }, allowed: readonly Route[]): boolean {
  if (!id) return false;
  return kind === "teacher" ? teacherIds.has(id) : allowed.includes("students");
}
