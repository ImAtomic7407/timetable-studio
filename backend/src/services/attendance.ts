import { Prisma, TimetableStage, type AttendanceMark, type AttendanceMethod, type AttendanceStatus, type LeavePart } from "@prisma/client";
import { DAYS, parseCellKey, teacherCodeFor, type Day, type Timetable, type Teacher } from "@core";
import { prisma } from "../db/client.js";
import { mapDbToTimetable } from "./timetables/repository.js";
import { recordAudit } from "./audit.js";
import { findCard, QR_PREFIX } from "./qr.js";
import { NotFoundError, ServiceError, ValidationError } from "./errors.js";

/**
 * Teacher attendance. The registrar opens the attendance screen, starts
 * marking, and teachers show their card at the camera. A teacher is absent
 * until they are marked — there is no closing time.
 *
 * Who is on the list is the published timetable's teachers; that is also where
 * each teacher's classes today come from, which is what makes an absence mean
 * something (classes needing cover). All times are the college's local clock.
 */

// ---- Clock -----------------------------------------------------------------

const pad = (n: number) => String(n).padStart(2, "0");

/** The local calendar day, "YYYY-MM-DD". */
export const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** The local clock time, "HH:MM". */
export const clockTime = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const minutesOf = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Monday..Saturday for a "YYYY-MM-DD", or null on a Sunday. */
function weekdayOf(date: string): Day | null {
  const [y, m, d] = date.split("-").map(Number);
  const js = new Date(y, m - 1, d).getDay(); // 0 = Sunday
  return js === 0 ? null : DAYS[js - 1];
}

export function checkDate(date: string) {
  if (!DATE_RE.test(date) || Number.isNaN(new Date(date).getTime())) {
    throw new ValidationError("date must look like 2026-09-19");
  }
}

// ---- Times -------------------------------------------------------------------

export type Times = { onTimeUntil: string; halfDayAfter: string };

async function standingTimes(): Promise<Times> {
  const row = await prisma.attendanceSettings.findUnique({ where: { id: "default" } });
  return { onTimeUntil: row?.onTimeUntil ?? "09:00", halfDayAfter: row?.halfDayAfter ?? "11:40" };
}

/** The times in force on a date: that day's own, else the standing ones. */
export async function timesFor(date: string): Promise<Times & { changedForDay: boolean; standing: Times }> {
  const standing = await standingTimes();
  const day = await prisma.attendanceDay.findUnique({ where: { date } });
  const onTimeUntil = day?.onTimeUntil ?? standing.onTimeUntil;
  const halfDayAfter = day?.halfDayAfter ?? standing.halfDayAfter;
  return { onTimeUntil, halfDayAfter, changedForDay: !!(day?.onTimeUntil || day?.halfDayAfter), standing };
}

/** What an arrival at `at` ("HH:MM") counts as. */
export function gradeArrival(at: string, times: Times): { status: AttendanceStatus; minutesLate: number } {
  const late = Math.max(0, minutesOf(at) - minutesOf(times.onTimeUntil));
  if (late === 0) return { status: "ON_TIME", minutesLate: 0 };
  if (minutesOf(at) <= minutesOf(times.halfDayAfter)) return { status: "LATE", minutesLate: late };
  return { status: "HALF_DAY", minutesLate: late };
}

// ---- The published week --------------------------------------------------------

export async function publishedTimetable(): Promise<Timetable | null> {
  const row = await prisma.timetable.findFirst({ where: { stage: TimetableStage.PUBLISHED } });
  return row ? mapDbToTimetable(row) : null;
}

export type DayPeriod = {
  period: number;
  start: string;
  end: string;
  sectionId: string;
  sectionName: string;
  subjectName: string;
  roomName: string | null;
};

/** Each teacher's classes on one weekday, in period order. */
function classesOn(tt: Timetable, day: Day): Map<string, DayPeriod[]> {
  const { sections, subjects, rooms, grid } = tt.config;
  const byTeacher = new Map<string, DayPeriod[]>();
  for (const [key, cell] of Object.entries(tt.cells)) {
    if (!cell?.teacherId || !cell.subjectId) continue;
    const at = parseCellKey(key);
    if (at.day !== day) continue;
    const slot = grid.periods.find((p) => p.n === at.period);
    const list = byTeacher.get(cell.teacherId) ?? [];
    list.push({
      period: at.period,
      start: slot?.start ?? "",
      end: slot?.end ?? "",
      sectionId: at.sectionId,
      sectionName: sections.find((s) => s.id === at.sectionId)?.name ?? at.sectionId,
      subjectName: subjects.find((s) => s.id === cell.subjectId)?.name ?? cell.subjectId,
      roomName: rooms.find((r) => r.id === cell.roomId)?.name ?? null,
    });
    byTeacher.set(cell.teacherId, list);
  }
  for (const list of byTeacher.values()) list.sort((a, b) => a.period - b.period || a.sectionName.localeCompare(b.sectionName));
  return byTeacher;
}

/** The stream(s) a teacher teaches in, from the sections they have classes with. */
function streamsOf(tt: Timetable, teacherId: string): string[] {
  const programs = new Set<string>();
  for (const [key, cell] of Object.entries(tt.cells)) {
    if (cell?.teacherId !== teacherId) continue;
    const sec = tt.config.sections.find((s) => s.id === parseCellKey(key).sectionId);
    if (sec) programs.add(sec.program);
  }
  const named = [...programs].map(
    (p) => tt.config.streams.find((s) => s.id === p || s.code === p)?.name ?? p,
  );
  return named.sort();
}

function findTeacher(tt: Timetable, key: string): Teacher | undefined {
  return tt.config.teachers.find((t) => t.id === key);
}

// ---- The day's list ------------------------------------------------------------

export type TeacherStatus = "not_in" | "on_time" | "late" | "half_day" | "on_leave";

const STATUS_OUT: Record<AttendanceStatus, TeacherStatus> = {
  ON_TIME: "on_time",
  LATE: "late",
  HALF_DAY: "half_day",
  ON_LEAVE: "on_leave",
};
const STATUS_IN: Record<Exclude<TeacherStatus, "not_in">, AttendanceStatus> = {
  on_time: "ON_TIME",
  late: "LATE",
  half_day: "HALF_DAY",
  on_leave: "ON_LEAVE",
};

export type AttendanceTeacher = {
  key: string;
  name: string;
  code: string;
  streams: string[];
  status: TeacherStatus;
  arrivedAt: string | null;
  minutesLate: number;
  method: "scan" | "typed_code" | "by_hand" | null;
  /** Approved leave that day, if any. */
  leave: "full" | "first_half" | "second_half" | null;
  classes: DayPeriod[];
};

export type NeedsCover = DayPeriod & {
  teacherKey: string;
  teacherName: string;
  reason: "not_in" | "on_leave";
  /** The period has begun (or the day is past), so cover can no longer be arranged ahead. */
  started: boolean;
};

export type AttendanceDayView = {
  date: string;
  weekday: Day | null;
  now: string;
  isToday: boolean;
  timetable: { id: string; name: string } | null;
  times: Times & { changedForDay: boolean; standing: Times };
  counts: Record<TeacherStatus, number> & { total: number };
  teachers: AttendanceTeacher[];
  needsCover: NeedsCover[];
};

const METHOD_OUT: Record<AttendanceMethod, AttendanceTeacher["method"]> = {
  SCAN: "scan",
  TYPED_CODE: "typed_code",
  BY_HAND: "by_hand",
};

const LEAVE_PART: Record<LeavePart, NonNullable<AttendanceTeacher["leave"]>> = {
  FULL: "full",
  FIRST_HALF: "first_half",
  SECOND_HALF: "second_half",
};

const ORDER: Record<TeacherStatus, number> = { not_in: 0, late: 1, half_day: 2, on_time: 3, on_leave: 4 };

export async function dayView(date?: string, now = new Date()): Promise<AttendanceDayView> {
  const today = localDate(now);
  const d = date ?? today;
  checkDate(d);
  const weekday = weekdayOf(d);
  const [tt, times, marks, leaves] = await Promise.all([
    publishedTimetable(),
    timesFor(d),
    prisma.attendanceMark.findMany({ where: { date: d } }),
    prisma.leaveRequest.findMany({ where: { status: "APPROVED", fromDate: { lte: d }, toDate: { gte: d } } }),
  ]);
  const markBy = new Map(marks.map((m) => [m.teacherKey, m]));
  const leaveBy = new Map<string, AttendanceTeacher["leave"]>();
  for (const l of leaves) {
    const part = LEAVE_PART[l.part];
    const had = leaveBy.get(l.teacherKey);
    // A morning and an afternoon on one day make the whole day.
    leaveBy.set(l.teacherKey, had && had !== part ? "full" : part);
  }
  const lunchAfter = tt?.config.grid.lunchAfter ?? 0;
  const classes = tt && weekday ? classesOn(tt, weekday) : new Map<string, DayPeriod[]>();
  const nowClock = clockTime(now);
  const started = (start: string) => d < today || (d === today && !!start && start <= nowClock);

  const teachers: AttendanceTeacher[] = (tt?.config.teachers ?? []).map((t) => {
    const m = markBy.get(t.id);
    const leave = leaveBy.get(t.id) ?? null;
    // Unmarked: on leave for the whole day or the morning; expected otherwise.
    const status: TeacherStatus = m ? STATUS_OUT[m.status] : leave === "full" || leave === "first_half" ? "on_leave" : "not_in";
    return {
      key: t.id,
      name: t.name,
      code: teacherCodeFor(t.id),
      streams: streamsOf(tt!, t.id),
      status,
      arrivedAt: m?.arrivedAt?.toISOString() ?? null,
      minutesLate: m?.minutesLate ?? 0,
      method: m ? METHOD_OUT[m.method] : null,
      leave,
      classes: classes.get(t.id) ?? [],
    };
  });
  teachers.sort(
    (a, b) =>
      ORDER[a.status] - ORDER[b.status] ||
      (a.classes[0]?.period ?? 99) - (b.classes[0]?.period ?? 99) ||
      a.name.localeCompare(b.name),
  );

  const needsCover: NeedsCover[] = [];
  for (const t of teachers) {
    const mark = markBy.get(t.key);
    for (const c of t.classes) {
      // Leave is planned, so its periods need cover even if the teacher comes in.
      const onLeave =
        mark?.status === "ON_LEAVE" ||
        t.leave === "full" ||
        (t.leave === "first_half" && c.period <= lunchAfter) ||
        (t.leave === "second_half" && c.period > lunchAfter);
      const reason = onLeave ? "on_leave" : !mark ? "not_in" : null;
      if (reason) needsCover.push({ ...c, teacherKey: t.key, teacherName: t.name, reason, started: started(c.start) });
    }
  }
  needsCover.sort((a, b) => a.period - b.period || a.teacherName.localeCompare(b.teacherName));

  const counts = { total: teachers.length, not_in: 0, on_time: 0, late: 0, half_day: 0, on_leave: 0 };
  for (const t of teachers) counts[t.status]++;

  return {
    date: d,
    weekday,
    now: now.toISOString(),
    isToday: d === today,
    timetable: tt ? { id: tt.id, name: tt.name } : null,
    times,
    counts,
    teachers,
    needsCover,
  };
}

// ---- Scanning ------------------------------------------------------------------

export class AttendanceRefusedError extends ServiceError {
  constructor(code: "card_unknown" | "card_replaced" | "not_a_teacher" | "not_on_timetable" | "none_published", message: string) {
    super(message, 422, code);
  }
}

export type ScanResult = {
  outcome: "marked" | "already";
  teacher: { key: string; name: string };
  status: TeacherStatus;
  arrivedAt: string | null;
  minutesLate: number;
};

const scanResult = (outcome: ScanResult["outcome"], m: AttendanceMark): ScanResult => ({
  outcome,
  teacher: { key: m.teacherKey, name: m.teacherName },
  status: STATUS_OUT[m.status],
  arrivedAt: m.arrivedAt?.toISOString() ?? null,
  minutesLate: m.minutesLate,
});

/**
 * A card shown at the attendance camera (or its code typed in). Marks the
 * teacher's arrival now; a card already marked today changes nothing and says
 * when it was marked.
 */
export async function scan(code: string, actorUserId: string | undefined, now = new Date()): Promise<ScanResult> {
  const cred = await findCard(code);
  if (!cred?.user) {
    throw new AttendanceRefusedError("card_unknown", "This card is not from this system. Mark the teacher by hand from the list.");
  }
  if (cred.revokedAt) {
    throw new AttendanceRefusedError(
      "card_replaced",
      `This is an old card for ${cred.user.name} — it was replaced or cancelled. Mark them by hand from the list.`,
    );
  }
  const employeeCode = cred.user.teacher?.employeeCode;
  if (!employeeCode) {
    throw new AttendanceRefusedError("not_a_teacher", `${cred.user.name}'s card is not linked to a teacher.`);
  }
  const tt = await publishedTimetable();
  if (!tt) throw new AttendanceRefusedError("none_published", "No timetable is published, so there is no list of teachers to mark.");
  const teacher = tt.config.teachers.find((t) => t.id === employeeCode || teacherCodeFor(t.id) === employeeCode);
  if (!teacher) {
    throw new AttendanceRefusedError("not_on_timetable", `${cred.user.name} is not a teacher on the published timetable.`);
  }

  const date = localDate(now);
  const existing = await prisma.attendanceMark.findUnique({ where: { date_teacherKey: { date, teacherKey: teacher.id } } });
  if (existing) return scanResult("already", existing);

  const graded = gradeArrival(clockTime(now), await timesFor(date));
  try {
    const mark = await prisma.attendanceMark.create({
      data: {
        date,
        teacherKey: teacher.id,
        teacherName: teacher.name,
        status: graded.status,
        minutesLate: graded.minutesLate,
        arrivedAt: now,
        method: code.trim().startsWith(`${QR_PREFIX}:`) ? "SCAN" : "TYPED_CODE",
        markedByUserId: actorUserId ?? null,
      },
    });
    return scanResult("marked", mark);
  } catch (err) {
    // Two scans of one card in the same instant: the second finds the first.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      const first = await prisma.attendanceMark.findUniqueOrThrow({ where: { date_teacherKey: { date, teacherKey: teacher.id } } });
      return scanResult("already", first);
    }
    throw err;
  }
}

// ---- Marking by hand -------------------------------------------------------------

export type HandMark = {
  teacherKey: string;
  /** Defaults to today. */
  date?: string;
  /** "not_in" takes the mark away. Left out, the arrival time decides. */
  status?: TeacherStatus;
  /** Arrival "HH:MM"; defaults to now on today, required for another day. */
  at?: string;
  note?: string;
};

/** Mark, correct or clear one teacher's day. Every change is in the audit log. */
export async function markByHand(input: HandMark, actorUserId: string | undefined, now = new Date()) {
  const date = input.date ?? localDate(now);
  checkDate(date);
  if (input.at !== undefined && !TIME_RE.test(input.at)) throw new ValidationError("at must be a time like 09:05");

  const tt = await publishedTimetable();
  if (!tt) throw new AttendanceRefusedError("none_published", "No timetable is published, so there is no list of teachers to mark.");
  const teacher = findTeacher(tt, input.teacherKey);
  if (!teacher) throw new NotFoundError("Teacher", input.teacherKey);

  const where = { date_teacherKey: { date, teacherKey: teacher.id } };
  const before = await prisma.attendanceMark.findUnique({ where });

  if (input.status === "not_in") {
    if (before) await prisma.attendanceMark.delete({ where });
    await recordAudit({
      action: "attendance.clear",
      actorUserId,
      targetType: "teacher",
      targetId: teacher.id,
      detail: { date, was: before ? STATUS_OUT[before.status] : null },
    });
    return dayView(date, now);
  }

  let status: AttendanceStatus;
  let minutesLate = 0;
  let arrivedAt: Date | null = null;
  if (input.status === "on_leave") {
    status = "ON_LEAVE";
  } else {
    const at = input.at ?? (date === localDate(now) ? clockTime(now) : null);
    if (!at) throw new ValidationError("Give the time they arrived");
    const [y, mo, d] = date.split("-").map(Number);
    const [h, mi] = at.split(":").map(Number);
    arrivedAt = new Date(y, mo - 1, d, h, mi);
    const graded = gradeArrival(at, await timesFor(date));
    status = input.status ? STATUS_IN[input.status] : graded.status;
    minutesLate = graded.minutesLate;
  }

  const data = {
    teacherName: teacher.name,
    status,
    minutesLate,
    arrivedAt,
    method: "BY_HAND" as const,
    markedByUserId: actorUserId ?? null,
    note: input.note ?? "",
  };
  await prisma.attendanceMark.upsert({ where, create: { date, teacherKey: teacher.id, ...data }, update: data });
  await recordAudit({
    action: "attendance.mark",
    actorUserId,
    targetType: "teacher",
    targetId: teacher.id,
    detail: { date, status: STATUS_OUT[status], at: arrivedAt ? clockTime(arrivedAt) : null, was: before ? STATUS_OUT[before.status] : null },
  });
  return dayView(date, now);
}

// ---- Changing the times -------------------------------------------------------------

export type TimesChange = Partial<Times> & {
  /** Change only this day; left out, the standing times change. */
  date?: string;
  /** Go back to the standing times for `date`. */
  reset?: boolean;
};

/**
 * Change when on time ends and when a half day begins — for good, or for one
 * day. Arrivals already marked that day are graded again against the new
 * times, so moving 09:00 to 09:10 turns a 09:05 arrival into on time.
 */
export async function changeTimes(change: TimesChange, actorUserId: string | undefined, now = new Date()) {
  for (const k of ["onTimeUntil", "halfDayAfter"] as const) {
    const v = change[k];
    if (v !== undefined && !TIME_RE.test(v)) throw new ValidationError(`${k} must be a time like 09:00`);
  }
  if (change.date) checkDate(change.date);

  const today = localDate(now);
  const affected = change.date ?? today;
  const current = await timesFor(affected);
  const next: Times = change.reset
    ? current.standing
    : { onTimeUntil: change.onTimeUntil ?? current.onTimeUntil, halfDayAfter: change.halfDayAfter ?? current.halfDayAfter };
  if (minutesOf(next.onTimeUntil) >= minutesOf(next.halfDayAfter)) {
    throw new ValidationError("On time must end before a half day begins");
  }

  if (change.date) {
    if (change.reset) await prisma.attendanceDay.deleteMany({ where: { date: change.date } });
    else {
      const data = { onTimeUntil: next.onTimeUntil, halfDayAfter: next.halfDayAfter, updatedByUserId: actorUserId ?? null };
      await prisma.attendanceDay.upsert({ where: { date: change.date }, create: { date: change.date, ...data }, update: data });
    }
  } else {
    const data = { onTimeUntil: next.onTimeUntil, halfDayAfter: next.halfDayAfter, updatedByUserId: actorUserId ?? null };
    await prisma.attendanceSettings.upsert({ where: { id: "default" }, create: { id: "default", ...data }, update: data });
  }

  // Grade the affected day again. A standing change only reaches today when
  // today has no times of its own.
  const inForce = await timesFor(affected);
  if (change.date || !inForce.changedForDay) await regrade(affected, inForce);

  await recordAudit({
    action: "attendance.settings",
    actorUserId,
    detail: { scope: change.date ? `day ${change.date}` : "standing", reset: !!change.reset, ...next },
  });
  return dayView(affected, now);
}

async function regrade(date: string, times: Times) {
  const marks = await prisma.attendanceMark.findMany({ where: { date, status: { not: "ON_LEAVE" }, arrivedAt: { not: null } } });
  for (const m of marks) {
    const graded = gradeArrival(clockTime(m.arrivedAt!), times);
    if (graded.status !== m.status || graded.minutesLate !== m.minutesLate) {
      await prisma.attendanceMark.update({ where: { id: m.id }, data: graded });
    }
  }
}
