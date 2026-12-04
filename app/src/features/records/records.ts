import type { CellValue, Sheet } from "./xlsx";
import type { StudentStatus } from "../../data/api/students";

/**
 * Attendance records (office): what the server sends, and the rules the page
 * follows — date ranges, percentages, present/absent lists, and the rows that
 * go into the Excel file. Kept apart from the page so they are checked in tests.
 */

export type TeacherStatus = "not_in" | "on_time" | "late" | "half_day" | "on_leave";
export type Method = "scan" | "typed_code" | "by_hand" | "face" | null;

export type TeacherDayRow = {
  key: string; name: string; streams: string[]; status: TeacherStatus; arrivedAt: string | null;
  minutesLate: number; method: Method; leave: "full" | "first_half" | "second_half" | null; periods: number;
};
export type TeacherDay = {
  date: string; weekday: string | null; isToday: boolean;
  counts: Record<TeacherStatus, number> & { total: number };
  times: { onTimeUntil: string; halfDayAfter: string };
  teachers: TeacherDayRow[];
};
export type TeacherSummaryRow = { key: string; name: string; days: number; minutesLate: number } & Record<TeacherStatus, number>;
export type TeacherDayLine = { date: string; key: string; name: string; status: TeacherStatus; arrivedAt: string | null; minutesLate: number; method: Method };
export type TeacherRange = { from: string; to: string; teachers: TeacherSummaryRow[]; lines: TeacherDayLine[] };

export type ClassOption = { sectionId: string; streamCode: string; year: number; label: string; className: string };
export type RegisterRow = {
  id: string; date: string; period: number; startsAt: string; endsAt: string; sectionId: string;
  className: string; streamCode: string; subjectName: string; teacherName: string; present: number; total: number;
  /** Some of the register was marked on a phone away from the server: the office sees it, nobody else. */
  offline: boolean;
};
export type RegisterList = { from: string; to: string; items: RegisterRow[]; classes: ClassOption[] };
export type RegisterStudent = { rollNo: string; name: string; present: boolean; how: "scan" | "by_hand" | null; markedAt: string | null };
export type Register = Omit<RegisterRow, "id"> & { id: string; students: RegisterStudent[] };
export type StudentPercentRow = {
  studentId: string; rollNo: string; name: string; sectionId: string; className: string; attended: number; held: number;
  /** A student who has left or passed out is listed only for the classes they had while here. */
  status: StudentStatus;
  /** Only the subjects the student had: `subject` is a place in `subjects`. */
  bySubject: { subject: number; attended: number; held: number }[];
};
/** One class (`sectionId`), one stream, or the whole college when both are null. */
export type StudentPercentages = { from: string; to: string; sectionId: string | null; stream: string | null; subjects: string[]; students: StudentPercentRow[] };

/** Roll numbers in number order: 26BCA9 before 26BCA10 before 26BCA100. */
export const byRollNo = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });
export const STUDENT_STATUS_TEXT: Record<StudentStatus, string> = { ACTIVE: "Current", LEFT: "Left", PASSED_OUT: "Passed out" };

/** Days the server answers for at once (it refuses more). */
export const TEACHER_SPAN = 62;
export const STUDENT_SPAN = 200;
/** Below this share of classes a student is shown as short of attendance. */
export const SHORT_OF = 75;

export const STATUS_TEXT: Record<TeacherStatus, string> = {
  not_in: "Not in", on_time: "On time", late: "Late", half_day: "Half day", on_leave: "On leave",
};
export const METHOD_TEXT: Record<Exclude<Method, null>, string> = {
  scan: "Card", typed_code: "Typed code", by_hand: "By hand", face: "Face",
};
const HOW_TEXT = { scan: "Scanned", by_hand: "By hand" } as const;

// ---- Dates -----------------------------------------------------------------------------

const pad = (n: number) => String(n).padStart(2, "0");
export const isoOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dayAt = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
};
export const addDays = (iso: string, n: number) => {
  const d = dayAt(iso);
  return isoOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
};
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** How many days from–to covers, both ends counted. */
export const spanDays = (from: string, to: string) => Math.round((dayAt(to).getTime() - dayAt(from).getTime()) / 86_400_000) + 1;

export type Preset = "today" | "week" | "month" | "last30" | "overall";
/** "Overall" is as far back as the server answers for (there are no term dates yet); pages that allow less leave it out. */
export const PRESETS: { key: Preset; text: string }[] = [
  { key: "today", text: "Today" }, { key: "week", text: "This week" }, { key: "month", text: "This month" }, { key: "last30", text: "Last 30 days" },
  { key: "overall", text: "Overall" },
];

/** A ready range, ending today. The week starts on Monday. */
export function presetRange(p: Preset, now = new Date()): { from: string; to: string } {
  const to = isoOf(now);
  if (p === "today") return { from: to, to };
  if (p === "week") return { from: addDays(to, -((now.getDay() + 6) % 7)), to };
  if (p === "month") return { from: `${to.slice(0, 8)}01`, to };
  if (p === "overall") return { from: addDays(to, -(STUDENT_SPAN - 1)), to };
  return { from: addDays(to, -29), to };
}

/** What is wrong with a range, in the page's words, or null when it can be asked for. */
export function rangeProblem(from: string, to: string, max: number): string | null {
  if (!ISO.test(from) || !ISO.test(to)) return "Pick both days.";
  if (from > to) return "The first day comes after the last.";
  if (spanDays(from, to) > max) return `Pick at most ${max} days at a time.`;
  return null;
}

/** "Mon 14 Oct 2026". */
export const dayText = (iso: string) =>
  dayAt(iso).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
export const rangeText = (from: string, to: string) => (from === to ? dayText(from) : `${dayText(from)} – ${dayText(to)}`);
const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** One week (Monday to Sunday) or one month of classes, counted. */
export type Span = { from: string; to: string; present: number; total: number };
/** A week as "12 – 18 Oct" (or "28 Sep – 4 Oct" across months), a month as "October 2026". */
export function spanText(s: { from: string; to: string }, by: "week" | "month"): string {
  const [fy, fm, fd] = s.from.split("-").map(Number);
  const [, tm, td] = s.to.split("-").map(Number);
  if (by === "month") return `${MONTH[fm - 1]} ${fy}`;
  const short = (m: number) => MONTH[m - 1].slice(0, 3);
  return fm === tm ? `${fd} – ${td} ${short(tm)}` : `${fd} ${short(fm)} – ${td} ${short(tm)}`;
}
export const clockOf = (iso: string | null) =>
  iso ? new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false }) : "";

// ---- Numbers ---------------------------------------------------------------------------

/** Whole-number percent, or null when nothing was held. */
export const percent = (attended: number, held: number): number | null => (held > 0 ? Math.round((attended / held) * 100) : null);
export const percentText = (attended: number, held: number) => {
  const p = percent(attended, held);
  return p === null ? "–" : `${p}%`;
};
export const isShort = (attended: number, held: number) => {
  const p = percent(attended, held);
  return p !== null && p < SHORT_OF;
};

// ---- Each student ----------------------------------------------------------------------

export type PercentSort = "roll" | "name" | "class" | "percent" | "held";
export type PercentQuery = {
  /** Roll no. or part of a name; looked for on this page only. */
  find: string;
  /** A subject's name, or "" for all classes together. */
  subject: string;
  /** Keep only those under this percent, or null for everyone. */
  under: number | null;
  sort: PercentSort;
  desc: boolean;
};
/** One line of the list: the student and the counts it is judged by. */
export type PercentLine = { row: StudentPercentRow; attended: number; held: number };

/**
 * The Each student list as the filters choose. With a subject picked, students
 * who did not have that subject drop out and everything is judged by that
 * subject alone. A student with nothing held is never "under" a percent and
 * sorts last by percent either way.
 */
export function percentLines(p: StudentPercentages, q: PercentQuery): PercentLine[] {
  const at = q.subject ? p.subjects.indexOf(q.subject) : -1;
  const look = q.find.trim().toLowerCase();
  const lines: PercentLine[] = [];
  for (const row of p.students) {
    if (look && !row.name.toLowerCase().includes(look) && !row.rollNo.toLowerCase().includes(look)) continue;
    let counts = { attended: row.attended, held: row.held };
    if (q.subject) {
      const b = row.bySubject.find((x) => x.subject === at);
      if (!b) continue;
      counts = { attended: b.attended, held: b.held };
    }
    if (q.under !== null) {
      const pc = percent(counts.attended, counts.held);
      if (pc === null || pc >= q.under) continue;
    }
    lines.push({ row, ...counts });
  }
  const sign = q.desc ? -1 : 1;
  const byRoll = (a: PercentLine, b: PercentLine) => byRollNo(a.row.rollNo, b.row.rollNo);
  const key: Record<PercentSort, (a: PercentLine, b: PercentLine) => number> = {
    roll: (a, b) => sign * byRoll(a, b),
    name: (a, b) => sign * a.row.name.localeCompare(b.row.name) || byRoll(a, b),
    class: (a, b) => sign * a.row.className.localeCompare(b.row.className) || byRoll(a, b),
    held: (a, b) => sign * (a.held - b.held) || byRoll(a, b),
    percent: (a, b) => {
      const x = a.held ? a.attended / a.held : null, y = b.held ? b.attended / b.held : null;
      if (x === null || y === null) return x === y ? byRoll(a, b) : x === null ? 1 : -1;
      return sign * (x - y) || byRoll(a, b);
    },
  };
  return lines.sort(key[q.sort]);
}

/** A register's two lists, each by roll no. */
export function splitRegister(students: RegisterStudent[]) {
  const byRoll = [...students].sort((a, b) => byRollNo(a.rollNo, b.rollNo));
  return { present: byRoll.filter((s) => s.present), absent: byRoll.filter((s) => !s.present) };
}

/** A teacher's day in a few words: "On time · 08:40", "Late · 09:12, 12 min". */
export function arrivalText(t: { status: TeacherStatus; arrivedAt: string | null; minutesLate: number }) {
  const at = clockOf(t.arrivedAt);
  if (!at) return "";
  return t.minutesLate && t.status !== "on_time" ? `${at}, ${t.minutesLate} min late` : at;
}

/** Narrow a list by stream and class, as the filters at the top choose. */
export function classesFor(classes: ClassOption[], stream: string) {
  return stream ? classes.filter((c) => c.streamCode === stream) : classes;
}
export const streamsOf = (classes: ClassOption[]) => [...new Set(classes.map((c) => c.streamCode))].sort();

// ---- Excel rows --------------------------------------------------------------------------

const dash = (v: string | null | undefined) => v || "";

export function teacherDaySheets(d: TeacherDay): Sheet[] {
  const rows: CellValue[][] = [["Teacher", "Streams", "Status", "Arrived", "Minutes late", "Marked by", "Classes that day"]];
  for (const t of d.teachers) {
    rows.push([t.name, t.streams.join(", "), STATUS_TEXT[t.status], clockOf(t.arrivedAt), t.minutesLate || null, t.method ? METHOD_TEXT[t.method] : "", t.periods]);
  }
  return [{ name: `Teachers ${d.date}`, rows }];
}

export function teacherRangeSheets(r: TeacherRange): Sheet[] {
  const sum: CellValue[][] = [["Teacher", "Days expected", "On time", "Late", "Half day", "On leave", "Not in", "Minutes late in all"]];
  for (const t of r.teachers) sum.push([t.name, t.days, t.on_time, t.late, t.half_day, t.on_leave, t.not_in, t.minutesLate]);
  const days: CellValue[][] = [["Date", "Teacher", "Status", "Arrived", "Minutes late", "Marked by"]];
  for (const l of r.lines) days.push([l.date, l.name, STATUS_TEXT[l.status], clockOf(l.arrivedAt), l.minutesLate || null, l.method ? METHOD_TEXT[l.method] : ""]);
  return [{ name: "Summary", rows: sum }, { name: "Day by day", rows: days }];
}

export function registerListSheets(items: RegisterRow[]): Sheet[] {
  const rows: CellValue[][] = [["Date", "Time", "Stream", "Class", "Subject", "Teacher", "Present", "On the register", "Percent", "Marked offline"]];
  for (const r of items) {
    rows.push([r.date, `${r.startsAt}–${r.endsAt}`, r.streamCode, r.className, r.subjectName, r.teacherName, r.present, r.total, percent(r.present, r.total), r.offline ? "Yes" : ""]);
  }
  return [{ name: "Class registers", rows }];
}

export function registerSheets(r: Register): Sheet[] {
  const head = (label: string): CellValue[] => [label, "", ""];
  const { present, absent } = splitRegister(r.students);
  const rows: CellValue[][] = [
    ["Roll no.", "Name", "Present", "How marked", "Marked at"],
    ...r.students.slice().sort((a, b) => byRollNo(a.rollNo, b.rollNo))
      .map((s) => [s.rollNo, s.name, s.present ? "Yes" : "No", s.how ? HOW_TEXT[s.how] : "", clockOf(s.markedAt)]),
  ];
  const about: CellValue[][] = [
    head("Class register"),
    ["Class", r.className, ""], ["Subject", r.subjectName, ""], ["Teacher", r.teacherName, ""],
    ["Date", r.date, ""], ["Time", `${r.startsAt}–${r.endsAt}`, ""],
    ["Present", present.length, ""], ["Absent", absent.length, ""],
    ["Marked offline", r.offline ? "Yes" : "No", ""],
  ];
  return [{ name: "Register", rows }, { name: "About", rows: about }];
}

/** The rows of the Each student list as shown: one subject's counts or overall, found, cut at a percent, sorted.
 *  A second sheet says what the list is (dates, class, subject, filters), so a saved file explains itself. */
export function percentSheets(
  p: StudentPercentages, rows: PercentLine[], title: string, subject = "",
  opts: { under?: number | null; find?: string; on?: Date } = {},
): Sheet[] {
  const one = p.sectionId !== null;
  const per = one && !subject ? p.subjects : [];
  const head = (w: string) => (subject ? `${subject} ${w}` : w[0].toUpperCase() + w.slice(1));
  const out: CellValue[][] = [[
    "Roll no.", "Name", "Status", ...(one ? [] : ["Class"]), ...per.flatMap((s) => [`${s} attended`, `${s} held`]),
    head("attended"), head("held"), head("percent"),
  ]];
  for (const { row: s, attended, held } of rows) {
    const cells = per.flatMap((_, i) => {
      const b = s.bySubject.find((x) => x.subject === i);
      return b ? [b.attended, b.held] : [null, null];
    });
    out.push([s.rollNo, s.name, STUDENT_STATUS_TEXT[s.status], ...(one ? [] : [s.className]), ...cells, attended, held, percent(attended, held)]);
  }
  const on = opts.on ?? new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const find = opts.find?.trim() ?? "";
  const about: CellValue[][] = [
    ["What", "Value"],
    ["Classes from", p.from],
    ["Classes to", p.to],
    ["Who", title],
    ["Subject", subject || "All subjects"],
    ["Only students under", opts.under != null ? `${opts.under}%` : "Everyone"],
    ...(find ? [["Found by", find] as CellValue[]] : []),
    ["Students on the list", rows.length],
    ["Saved on", `${on.getFullYear()}-${pad(on.getMonth() + 1)}-${pad(on.getDate())} ${pad(on.getHours())}:${pad(on.getMinutes())}`],
  ];
  return [{ name: dash(title) || "Students", rows: out }, { name: "About", rows: about }];
}

/** "Class registers 2026-10-01 to 2026-10-14". */
export const fileFor = (what: string, from: string, to: string) => (from === to ? `${what} ${from}` : `${what} ${from} to ${to}`);
