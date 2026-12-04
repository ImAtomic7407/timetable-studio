import { Prisma, type StudentStatus } from "@prisma/client";
import type { Day } from "@core";
import { prisma } from "../db/client.js";
import { checkDate, classesOn, dayView, localDate, peopleOf, publishedTimetable, weekdayOf, type DayPeriod, type TeacherStatus } from "./attendance.js";
import { publishedClassNames } from "./classCatalog.js";
import { NotFoundError, ValidationError } from "./errors.js";
import { spans } from "./attendanceSpans.js";

/**
 * Attendance records for the office (permission `attendance.records`): every
 * teacher's arrivals and every class register, to read and export. Nothing
 * here writes. Students appear by roll no. and name only; no contact details,
 * photos or card codes, and no teacher's desk code.
 */

/** The longest stretch of teacher days in one answer: two months. */
export const TEACHER_SPAN_DAYS = 62;
/** The longest stretch for students' percentages: a semester and a bit. */
export const STUDENT_SPAN_DAYS = 200;

const MS_DAY = 24 * 60 * 60 * 1000;
const dayAt = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const addDays = (iso: string, n: number) => {
  const d = dayAt(iso);
  return localDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
};

/** A from–to pair, checked: real dates, in order, no longer than `max` days. */
export function checkRange(from: string | undefined, to: string | undefined, max: number, now = new Date()) {
  const end = to ?? localDate(now);
  const start = from ?? addDays(end, -6);
  checkDate(start);
  checkDate(end);
  if (start > end) throw new ValidationError("from must be on or before to");
  const days = Math.round((dayAt(end).getTime() - dayAt(start).getTime()) / MS_DAY) + 1;
  if (days > max) throw new ValidationError(`Pick at most ${max} days at a time`);
  return { from: start, to: end };
}

// ---- Teachers ------------------------------------------------------------------------

export type TeacherDayRow = {
  key: string;
  name: string;
  streams: string[];
  status: TeacherStatus;
  arrivedAt: string | null;
  minutesLate: number;
  method: "scan" | "typed_code" | "by_hand" | "face" | null;
  leave: "full" | "first_half" | "second_half" | null;
  periods: number;
};

/** One day of teacher attendance, as the desk sees it, without the desk codes. */
export async function teacherDay(date?: string, now = new Date()) {
  const v = await dayView(date, now);
  const teachers: TeacherDayRow[] = v.teachers.map((t) => ({
    key: t.key, name: t.name, streams: t.streams, status: t.status, arrivedAt: t.arrivedAt,
    minutesLate: t.minutesLate, method: t.method, leave: t.leave, periods: t.classes.length,
  }));
  return { date: v.date, weekday: v.weekday, isToday: v.isToday, counts: v.counts, times: { onTimeUntil: v.times.onTimeUntil, halfDayAfter: v.times.halfDayAfter }, teachers };
}

const STATUS_OF = { ON_TIME: "on_time", LATE: "late", HALF_DAY: "half_day", ON_LEAVE: "on_leave" } as const;
const METHOD_OF = { SCAN: "scan", TYPED_CODE: "typed_code", BY_HAND: "by_hand", FACE: "face" } as const;

export type TeacherSummaryRow = {
  key: string;
  name: string;
  /** Days the teacher had classes (or was marked) in the range, up to today. */
  days: number;
  on_time: number;
  late: number;
  half_day: number;
  on_leave: number;
  not_in: number;
  minutesLate: number;
};
export type TeacherDayLine = { date: string; key: string; name: string; status: TeacherStatus; arrivedAt: string | null; minutesLate: number; method: TeacherDayRow["method"] };

/**
 * Every teacher over a range of days: one line per teacher and day they were
 * expected (they had classes that weekday) or were marked, and a total per
 * teacher. Days after today are left out.
 */
export async function teacherRange(fromIn?: string, toIn?: string, now = new Date()) {
  const { from, to } = checkRange(fromIn, toIn, TEACHER_SPAN_DAYS, now);
  const today = localDate(now);
  const last = to < today ? to : today;
  const [tt, marks, leaves] = await Promise.all([
    publishedTimetable(),
    prisma.attendanceMark.findMany({
      where: { date: { gte: from, lte: last } },
      select: { date: true, teacherKey: true, teacherId: true, teacherName: true, status: true, arrivedAt: true, minutesLate: true, method: true },
    }),
    prisma.leaveRequest.findMany({
      where: { status: "APPROVED", fromDate: { lte: last }, toDate: { gte: from } },
      select: { teacherKey: true, teacherId: true, fromDate: true, toDate: true, part: true },
    }),
  ]);
  // Marks and leave belong to the person; after a merge two timetable ids can name one person.
  const ttKeys = (tt?.config.teachers ?? []).map((t) => t.id);
  const { personOf, leftBy } = await peopleOf([...ttKeys, ...marks.map((m) => m.teacherKey)]);
  const markAt = new Map(marks.map((m) => [`${m.date}|${m.teacherId}`, m]));
  const byWeekday = new Map<Day, Map<string, DayPeriod[]>>();
  // Each person: the first timetable id and name they appear under, and all their ids.
  const people = new Map<string, { key: string; name: string; keys: string[] }>();
  const add = (key: string, name: string, who = personOf(key)) => {
    const p = people.get(who);
    if (!p) people.set(who, { key, name, keys: [key] });
    else if (!p.keys.includes(key)) p.keys.push(key);
  };
  for (const t of tt?.config.teachers ?? []) add(t.id, t.name);
  for (const m of marks) add(m.teacherKey, m.teacherName, m.teacherId);

  const lines: TeacherDayLine[] = [];
  for (let d = from; d <= last; d = addDays(d, 1)) {
    const wd = weekdayOf(d);
    if (!wd) continue;
    if (tt && !byWeekday.has(wd)) byWeekday.set(wd, classesOn(tt, wd));
    const classes = byWeekday.get(wd);
    for (const [who, p] of people) {
      const m = markAt.get(`${d}|${who}`);
      // From the day they left, a day without a mark is not a day they were expected.
      if (!m && (leftBy(p.key, d) || !p.keys.some((k) => classes?.get(k)?.length))) continue;
      // Unmarked: on leave for the whole day or the morning counts as leave, as on the desk.
      const leave = leaves.find((l) => l.teacherId === who && l.fromDate <= d && l.toDate >= d && l.part !== "SECOND_HALF");
      const status: TeacherStatus = m ? STATUS_OF[m.status] : leave ? "on_leave" : "not_in";
      lines.push({ date: d, key: p.key, name: p.name, status, arrivedAt: m?.arrivedAt?.toISOString() ?? null, minutesLate: m?.minutesLate ?? 0, method: m ? METHOD_OF[m.method] : null });
    }
  }

  const sum = new Map<string, TeacherSummaryRow>();
  for (const l of lines) {
    const s = sum.get(l.key) ?? { key: l.key, name: l.name, days: 0, on_time: 0, late: 0, half_day: 0, on_leave: 0, not_in: 0, minutesLate: 0 };
    s.days++;
    s[l.status]++;
    s.minutesLate += l.minutesLate;
    sum.set(l.key, s);
  }
  lines.sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name));
  const teachers = [...sum.values()].sort((a, b) => a.name.localeCompare(b.name));
  return { from, to, teachers, lines };
}

// ---- Students ------------------------------------------------------------------------

/** The classes that have at least one register, for the filters. */
async function classesWithRegisters() {
  const [sections, names] = await Promise.all([
    prisma.section.findMany({
      where: { classAttendance: { some: {} } },
      select: { id: true, yearNumber: true, label: true, stream: { select: { code: true } } },
    }),
    publishedClassNames(),
  ]);
  return sections
    .map((s) => ({ sectionId: s.id, streamCode: s.stream.code, year: s.yearNumber, label: s.label, className: names.get(s.id)?.className ?? `${s.stream.code} ${s.yearNumber}${s.label}` }))
    .sort((a, b) => a.streamCode.localeCompare(b.streamCode) || a.year - b.year || a.label.localeCompare(b.label));
}

async function countsOf(sheetIds: string[]) {
  const out = new Map<string, { present: number; total: number }>(sheetIds.map((id) => [id, { present: 0, total: 0 }]));
  if (!sheetIds.length) return out;
  const rows = await prisma.studentAttendance.groupBy({ by: ["sheetId", "present"], where: { sheetId: { in: sheetIds } }, _count: { _all: true } });
  for (const r of rows) {
    const c = out.get(r.sheetId)!;
    c.total += r._count._all;
    if (r.present) c.present += r._count._all;
  }
  return out;
}

export type RegisterQuery = { from?: string; to?: string; stream?: string; section?: string; before?: string; limit?: number };
export type RegisterRow = {
  id: string; date: string; period: number; startsAt: string; endsAt: string;
  sectionId: string; className: string; streamCode: string; subjectName: string; teacherName: string;
  present: number; total: number;
  /** Some of this register was marked on a phone away from the server (the office sees it, nobody else). */
  offline: boolean;
};

/** Class registers in a range, newest first, `limit` at a time (`before` = the last id shown). */
export async function registers(q: RegisterQuery = {}, now = new Date()) {
  const { from, to } = checkRange(q.from, q.to, STUDENT_SPAN_DAYS, now);
  const limit = Math.min(Math.max(Math.trunc(q.limit ?? 50) || 50, 1), 200);
  const where: Prisma.ClassAttendanceWhereInput = {
    date: { gte: from, lte: to },
    ...(q.section ? { sectionId: q.section } : {}),
    ...(q.stream ? { section: { stream: { code: q.stream } } } : {}),
  };
  const rows = await prisma.classAttendance.findMany({
    where,
    orderBy: [{ date: "desc" }, { startsAt: "desc" }, { id: "desc" }],
    take: limit,
    ...(q.before ? { cursor: { id: q.before }, skip: 1 } : {}),
    select: {
      id: true, date: true, period: true, startsAt: true, endsAt: true, sectionId: true, className: true, subjectName: true, teacherName: true, offline: true,
      section: { select: { stream: { select: { code: true } } } },
    },
  });
  const counts = await countsOf(rows.map((r) => r.id));
  const items: RegisterRow[] = rows.map((r) => ({
    id: r.id, date: r.date, period: r.period, startsAt: r.startsAt, endsAt: r.endsAt, sectionId: r.sectionId,
    className: r.className, streamCode: r.section.stream.code, subjectName: r.subjectName, teacherName: r.teacherName, offline: r.offline,
    ...counts.get(r.id)!,
  }));
  return { from, to, items, classes: await classesWithRegisters() };
}

export type RegisterStudent = { rollNo: string; name: string; present: boolean; how: "scan" | "by_hand" | null; markedAt: string | null };

/** One class register: who was there and who was not, by roll no. */
export async function register(id: string) {
  const s = await prisma.classAttendance.findUnique({
    where: { id },
    select: {
      id: true, date: true, period: true, startsAt: true, endsAt: true, sectionId: true, className: true, subjectName: true, teacherName: true, offline: true,
      section: { select: { stream: { select: { code: true } } } },
      students: { select: { present: true, how: true, markedAt: true, student: { select: { rollNo: true, name: true } } } },
    },
  });
  if (!s) throw new NotFoundError("Class register", id);
  const students: RegisterStudent[] = s.students
    .map((r) => ({
      rollNo: r.student.rollNo, name: r.student.name, present: r.present,
      how: r.how === "SCAN" ? ("scan" as const) : r.how === "BY_HAND" ? ("by_hand" as const) : null,
      markedAt: r.markedAt?.toISOString() ?? null,
    }))
    .sort((a, b) => byRollNo(a.rollNo, b.rollNo));
  const present = students.filter((x) => x.present).length;
  return {
    id: s.id, date: s.date, period: s.period, startsAt: s.startsAt, endsAt: s.endsAt, sectionId: s.sectionId,
    className: s.className, streamCode: s.section.stream.code, subjectName: s.subjectName, teacherName: s.teacherName,
    present, total: students.length, offline: s.offline, students,
  };
}

/** Roll numbers in order as numbers: 26BCA200 before 26BCA1000. */
const byRollNo = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

export type StudentPercentRow = {
  studentId: string; rollNo: string; name: string;
  /** Where the student is now (a student who moved shows their present class). */
  sectionId: string; className: string;
  /** Current, left or passed out: an export read later must say who is no longer here. */
  status: StudentStatus;
  attended: number; held: number;
  /** Only the subjects the student had in these days: `subject` is a place in `subjects`. */
  bySubject: { subject: number; attended: number; held: number }[];
};

/**
 * Each student's attendance over a range, for one class, one stream or the
 * whole college: classes held while they were on the register, classes
 * attended, overall and per subject. Counted in the database (one grouped
 * query over the indexed register dates), so a semester is still one small answer.
 */
export async function studentPercentages(q: { section?: string; stream?: string; from?: string; to?: string }, now = new Date()) {
  const { from, to } = checkRange(q.from, q.to, STUDENT_SPAN_DAYS, now);
  if (q.section) {
    const sec = await prisma.section.findUnique({ where: { id: q.section }, select: { id: true } });
    if (!sec) throw new NotFoundError("Class", q.section);
  } else if (q.stream) {
    const st = await prisma.stream.findUnique({ where: { code: q.stream }, select: { id: true } });
    if (!st) throw new NotFoundError("Stream", q.stream);
  }
  const which = q.section
    ? Prisma.sql`AND ca."sectionId" = ${q.section}`
    : q.stream
      ? Prisma.sql`AND ca."sectionId" IN (SELECT sec."id" FROM "Section" sec JOIN "Stream" st ON st."id" = sec."streamId" WHERE st."code" = ${q.stream})`
      : Prisma.empty;
  const rows = await prisma.$queryRaw<{ studentId: string; subjectName: string; held: number; attended: number }[]>`
    SELECT sa."studentId", ca."subjectName", COUNT(*)::int AS held, (COUNT(*) FILTER (WHERE sa."present"))::int AS attended
    FROM "StudentAttendance" sa JOIN "ClassAttendance" ca ON ca."id" = sa."sheetId"
    WHERE ca."date" >= ${from} AND ca."date" <= ${to} ${which}
    GROUP BY sa."studentId", ca."subjectName"`;
  const subjects = [...new Set(rows.map((r) => r.subjectName))].sort((a, b) => a.localeCompare(b));
  const col = new Map(subjects.map((s, i) => [s, i]));
  const ids = [...new Set(rows.map((r) => r.studentId))];
  // A current student of the class (or stream, or college) with no register rows yet, such as one
  // who joined after the last register, is still on the list with nothing held. Only when the
  // range has registers at all: an empty range stays an empty answer.
  const here = q.section ? { sectionId: q.section } : q.stream ? { section: { stream: { code: q.stream } } } : {};
  const select = { id: true, rollNo: true, name: true, sectionId: true, status: true, section: { select: { yearNumber: true, label: true, stream: { select: { code: true } } } } } as const;
  const [people, names] = await Promise.all([
    ids.length
      ? prisma.student.findMany({ where: { OR: [{ id: { in: ids } }, { status: "ACTIVE", ...here }] }, select })
      : [],
    publishedClassNames(),
  ]);
  const byId = new Map<string, StudentPercentRow>(people.map((p) => [p.id, {
    studentId: p.id, rollNo: p.rollNo, name: p.name, sectionId: p.sectionId, status: p.status,
    className: names.get(p.sectionId)?.className ?? `${p.section.stream.code} year ${p.section.yearNumber} ${p.section.label}`,
    attended: 0, held: 0, bySubject: [],
  }]));
  for (const r of rows) {
    const s = byId.get(r.studentId);
    if (!s) continue;
    s.held += r.held;
    s.attended += r.attended;
    s.bySubject.push({ subject: col.get(r.subjectName)!, attended: r.attended, held: r.held });
  }
  const students = [...byId.values()].sort((a, b) => byRollNo(a.rollNo, b.rollNo));
  for (const s of students) s.bySubject.sort((a, b) => a.subject - b.subject);
  return { from, to, sectionId: q.section ?? null, stream: q.section ? null : (q.stream ?? null), subjects, students };
}

/**
 * One student's attendance over a range, for their profile: overall, by
 * subject, week by week and month by month. Roll no. and counts only.
 */
export async function studentSummary(studentId: string, fromIn?: string, toIn?: string, now = new Date()) {
  const { from, to } = checkRange(fromIn, toIn, STUDENT_SPAN_DAYS, now);
  const who = await prisma.student.findUnique({ where: { id: studentId }, select: { id: true } });
  if (!who) throw new NotFoundError("Student", studentId);
  const rows = await prisma.studentAttendance.findMany({
    where: { studentId, sheet: { date: { gte: from, lte: to } } },
    select: { present: true, sheet: { select: { date: true, subjectName: true } } },
  });
  const by = new Map<string, { subject: string; attended: number; held: number }>();
  let attended = 0;
  for (const r of rows) {
    const s = by.get(r.sheet.subjectName) ?? by.set(r.sheet.subjectName, { subject: r.sheet.subjectName, attended: 0, held: 0 }).get(r.sheet.subjectName)!;
    s.held++;
    if (r.present) { s.attended++; attended++; }
  }
  const marks = rows.map((r) => ({ date: r.sheet.date, present: r.present }));
  return {
    from, to, attended, held: rows.length,
    bySubject: [...by.values()].sort((a, b) => a.subject.localeCompare(b.subject)),
    weeks: spans(marks, "week"), months: spans(marks, "month"),
  };
}

// ---- The timetable's week ---------------------------------------------------------------

const DAY_NAMES: Day[] = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export type WeekRegister = { id: string; classId: string; date: string; period: number; teacherName: string; present: number; total: number };
export type WeekCover = { classId: string; date: string; period: number; coverName: string; absentName: string };

/**
 * What the office's timetable shows over a week (Monday to Saturday, the week of
 * `date`): each class register held, the stand-ins, and each class's strength
 * today. Keyed by the timetable's own class ids so a grid cell finds its own.
 * Counts and teachers' names only, never a student.
 */
export async function week(date?: string, now = new Date()) {
  const at = date ?? localDate(now);
  checkDate(at);
  const back = (dayAt(at).getDay() + 6) % 7; // Monday = 0
  const from = addDays(at, -back);
  const to = addDays(from, 5);
  const dates = Object.fromEntries(DAY_NAMES.map((d, i) => [d, addDays(from, i)])) as Record<Day, string>;
  const today = localDate(now);
  const [sheets, covers, names, placed] = await Promise.all([
    prisma.classAttendance.findMany({
      where: { date: { gte: from, lte: to } },
      select: { id: true, classId: true, date: true, period: true, teacherName: true },
    }),
    prisma.coverAssignment.findMany({
      where: { date: { gte: from, lte: to }, releasedAt: null },
      select: { sectionId: true, date: true, period: true, coverName: true, absentName: true },
    }),
    publishedClassNames(),
    prisma.studentPlacement.groupBy({
      by: ["sectionId"],
      where: { fromDay: { lte: new Date(`${today}T00:00:00.000Z`) }, OR: [{ toDay: null }, { toDay: { gt: new Date(`${today}T00:00:00.000Z`) } }] },
      _count: { _all: true },
    }),
  ]);
  const counts = await countsOf(sheets.map((s) => s.id));
  const registers: WeekRegister[] = sheets.map((s) => ({ id: s.id, classId: s.classId, date: s.date, period: s.period, teacherName: s.teacherName, ...counts.get(s.id)! }));
  const strength: Record<string, number> = {};
  for (const p of placed) {
    const classId = names.get(p.sectionId)?.classId;
    if (classId) strength[classId] = p._count._all;
  }
  const coverList: WeekCover[] = covers.map((c) => ({ classId: c.sectionId, date: c.date, period: c.period, coverName: c.coverName, absentName: c.absentName }));
  return { from, to, today, dates, strength, registers, covers: coverList };
}
