import type { Student, StudentProfile } from "../../data/api/students";
import type { StudentField } from "../../data/api/studentFields";
import { cellText, inOrder } from "./fields";
import { isShort, percent, spanText, type Span } from "../records/records";
import { shortDay } from "./classes";

/**
 * The rules of a student's profile, kept out of the screen so they can be
 * checked without a browser: which details show, the class history in words,
 * and the attendance lines week by week, month by month or by subject.
 */

/** One student's attendance over the last stretch, from `GET /api/attendance-records/students/:id`. */
export type StudentAttendance = {
  from: string;
  to: string;
  attended: number;
  held: number;
  bySubject: { subject: string; attended: number; held: number }[];
  weeks: Span[];
  months: Span[];
};

/** One line of the details: a field's label and the student's answer. */
export type DetailRow = { id: string; label: string; text: string; several: boolean };

/**
 * Everything the college keeps about them, from the same field list Student
 * settings shows: built-in details (date of birth, phones, address…) and the
 * fields staff added, in that order. Only answers that are filled in; private
 * ones only for a reader with `students.contacts`. A new field shows here
 * without any change to this screen.
 */
export function detailRows(fields: StudentField[], s: Pick<Student, "fields" | "memberships">, canContacts: boolean): DetailRow[] {
  return inOrder(fields)
    .filter((f) => !f.archived && f.kind !== "MEMBERSHIP" && (canContacts || !f.private))
    .map((f) => ({ id: f.id, label: f.label, text: cellText(f, s), several: f.rules?.lines === "several" }))
    .filter((r) => r.text);
}

/** One club list (a membership field) and the clubs they are in or wait on. */
export type ClubRow = { id: string; label: string; clubs: { name: string; waiting: boolean }[] };

/**
 * The clubs part: for each club list in the settings order, the clubs they are
 * in, then the ones they asked for and wait on. Private lists only for a reader
 * with `students.contacts`; lists they have nothing in are left out.
 */
export function clubRows(fields: StudentField[], s: Pick<Student, "memberships">, canContacts: boolean): ClubRow[] {
  return inOrder(fields)
    .filter((f) => !f.archived && f.kind === "MEMBERSHIP" && (canContacts || !f.private))
    .map((f) => {
      const mine = (s.memberships ?? []).filter((m) => m.fieldId === f.id);
      const name = (optionId: string) => f.options.find((o) => o.id === optionId)?.label ?? "a club";
      return {
        id: f.id, label: f.label,
        clubs: [
          ...mine.filter((m) => m.state === "CONFIRMED").map((m) => ({ name: name(m.optionId), waiting: false })),
          ...mine.filter((m) => m.state === "REQUESTED").map((m) => ({ name: name(m.optionId), waiting: true })),
        ],
      };
    })
    .filter((r) => r.clubs.length);
}

const END_TEXT = { MOVED: "Moved to another class", LEFT: "Left the college", PASSED_OUT: "Passed out" } as const;

/** A class they have been in: when, and how it ended. */
export function placementLine(p: StudentProfile["placements"][number]): { className: string; when: string; ended: string } {
  return {
    className: p.className,
    when: `${shortDay(p.fromDay)} – ${p.toDay ? shortDay(p.toDay) : "now"}`,
    ended: p.endReason ? END_TEXT[p.endReason] : "",
  };
}

export type AttendanceView = "week" | "month" | "subject";
export const ATTENDANCE_VIEWS: { key: AttendanceView; text: string }[] = [
  { key: "week", text: "By week" },
  { key: "month", text: "By month" },
  { key: "subject", text: "By subject" },
];
export type AttendanceLine = { key: string; label: string; attended: number; held: number; percent: number | null; short: boolean };

/** The lines of one view: newest week or month first; subjects by name. */
export function attendanceLines(a: StudentAttendance, view: AttendanceView): AttendanceLine[] {
  const line = (key: string, label: string, attended: number, held: number): AttendanceLine =>
    ({ key, label, attended, held, percent: percent(attended, held), short: isShort(attended, held) });
  if (view === "subject") return a.bySubject.map((s) => line(s.subject, s.subject, s.attended, s.held));
  return (view === "week" ? a.weeks : a.months).map((s) => line(s.from, spanText(s, view), s.present, s.total));
}
