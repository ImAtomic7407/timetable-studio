import { Prisma, type AttendanceMark, type AttendanceMethod, type AttendanceStatus, type LeavePart } from "@prisma/client";
import { DAYS, parseCellKey, teacherCodeFor, type Day, type Timetable, type Teacher } from "@core";
import { prisma } from "../db/client.js";
import { fromTimetable, publishedTimetable } from "./publishedTimetable.js";
import { recordAudit } from "./audit.js";
import { findCard, QR_PREFIX } from "./qr.js";
import { NotFoundError, ServiceError, ValidationError } from "./errors.js";
import { getSettings, patchSettings, type DeskMarking } from "./face.js";
import { linkKeys, teacherIdFor } from "./teacherKeys.js";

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
export function weekdayOf(date: string): Day | null {
  const [y, m, d] = date.split("-").map(Number);
  const js = new Date(y, m - 1, d).getDay(); // 0 = Sunday
  return js === 0 ? null : DAYS[js - 1];
}

export function checkDate(date: string) {
  // The round trip turns away days that do not exist, such as 2026-02-30.
  const at = DATE_RE.test(date) ? new Date(`${date}T00:00:00.000Z`) : null;
  if (!at || Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== date) {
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

// Kept in memory until it changes; see publishedTimetable.ts.
export { publishedTimetable };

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
export function classesOn(tt: Timetable, day: Day): Map<string, DayPeriod[]> {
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

/**
 * Who a timetable's teacher ids are on the master list. Marks and leave are
 * kept per person, and after a merge two timetable ids can name one person, so
 * every list goes through this rather than matching timetable ids.
 * `leftBy(key, date)`: the person had left by that day (marking is refused from then on).
 */
export async function peopleOf(keys: string[]) {
  const person = await linkKeys(keys);
  const ids = [...new Set(person.values())];
  const left = new Map(
    (ids.length ? await prisma.teacher.findMany({ where: { id: { in: ids }, leftOn: { not: null } }, select: { id: true, leftOn: true } }) : [])
      .map((t) => [t.id, t.leftOn!.toISOString().slice(0, 10)]),
  );
  const personOf = (key: string) => person.get(key) ?? key;
  return {
    personOf,
    leftBy: (key: string, date: string) => {
      const on = left.get(personOf(key));
      return !!on && on <= date;
    },
  };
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
  method: "scan" | "typed_code" | "by_hand" | "face" | null;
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
  /** How teachers are marked at the desk: by card, by face, or either. */
  deskMarking: DeskMarking;
};

const METHOD_OUT: Record<AttendanceMethod, AttendanceTeacher["method"]> = {
  SCAN: "scan",
  TYPED_CODE: "typed_code",
  BY_HAND: "by_hand",
  FACE: "face",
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
  const { personOf, leftBy } = await peopleOf((tt?.config.teachers ?? []).map((t) => t.id));
  // Marks and leave belong to the person, whichever timetable id they came in under.
  const markBy = new Map(marks.map((m) => [m.teacherId, m]));
  const leaveBy = new Map<string, AttendanceTeacher["leave"]>();
  for (const l of leaves) {
    const part = LEAVE_PART[l.part];
    const had = leaveBy.get(l.teacherId);
    // A morning and an afternoon on one day make the whole day.
    leaveBy.set(l.teacherId, had && had !== part ? "full" : part);
  }
  const lunchAfter = tt?.config.grid.lunchAfter ?? 0;
  const classes = tt && weekday ? fromTimetable(tt, `classesOn:${weekday}`, (t) => classesOn(t, weekday)) : new Map<string, DayPeriod[]>();
  const nowClock = clockTime(now);
  const started = (start: string) => d < today || (d === today && !!start && start <= nowClock);

  // One row per person: a second timetable id of the same person adds its classes to the first.
  const rows = new Map<string, AttendanceTeacher & { own: { c: DayPeriod; key: string }[] }>();
  for (const t of tt?.config.teachers ?? []) {
    const who = personOf(t.id);
    const own = (classes.get(t.id) ?? []).map((c) => ({ c, key: t.id }));
    const had = rows.get(who);
    if (had) {
      had.own.push(...own);
      had.streams = [...new Set([...had.streams, ...streamsOf(tt!, t.id)])].sort();
      continue;
    }
    const m = markBy.get(who);
    const leave = leaveBy.get(who) ?? null;
    // Unmarked: on leave for the whole day or the morning; expected otherwise.
    const status: TeacherStatus = m ? STATUS_OUT[m.status] : leave === "full" || leave === "first_half" ? "on_leave" : "not_in";
    rows.set(who, {
      key: t.id,
      name: t.name,
      code: teacherCodeFor(t.id),
      streams: streamsOf(tt!, t.id),
      status,
      arrivedAt: m?.arrivedAt?.toISOString() ?? null,
      minutesLate: m?.minutesLate ?? 0,
      method: m ? METHOD_OUT[m.method] : null,
      leave,
      classes: [],
      own,
    });
  }
  for (const r of rows.values()) {
    r.own.sort((a, b) => a.c.period - b.c.period);
    r.classes = r.own.map((o) => o.c);
  }
  // Someone who has left cannot be marked, so they are not on the list; their classes still need cover.
  const everyone = [...rows.entries()];
  const teachers: AttendanceTeacher[] = everyone
    .filter(([, r]) => !leftBy(r.key, d))
    .map(([, { own: _own, ...r }]) => r);
  teachers.sort(
    (a, b) =>
      ORDER[a.status] - ORDER[b.status] ||
      (a.classes[0]?.period ?? 99) - (b.classes[0]?.period ?? 99) ||
      a.name.localeCompare(b.name),
  );

  const needsCover: NeedsCover[] = [];
  for (const [who, t] of everyone) {
    const mark = markBy.get(who);
    for (const { c, key } of t.own) {
      // Leave is planned, so its periods need cover even if the teacher comes in.
      const onLeave =
        mark?.status === "ON_LEAVE" ||
        t.leave === "full" ||
        (t.leave === "first_half" && c.period <= lunchAfter) ||
        (t.leave === "second_half" && c.period > lunchAfter);
      const reason = onLeave ? "on_leave" : !mark ? "not_in" : null;
      if (reason) needsCover.push({ ...c, teacherKey: key, teacherName: t.name, reason, started: started(c.start) });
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
    deskMarking: (await getSettings()).deskMarking as DeskMarking,
  };
}

/** Choose how teachers are marked at the desk. Marking by hand from the list always works. */
export async function changeDeskMarking(deskMarking: DeskMarking, actorUserId: string | undefined): Promise<DeskMarking> {
  return (await patchSettings({ deskMarking }, actorUserId)).deskMarking as DeskMarking;
}

// ---- Scanning ------------------------------------------------------------------

export type RefusedCode = "cards_off" | "faces_off" | "face_unknown" | "card_unknown" | "card_replaced" | "not_a_teacher" | "not_on_timetable" | "none_published" | "account_off" | "teacher_left";

export class AttendanceRefusedError extends ServiceError {
  constructor(code: RefusedCode, message: string) {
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
  if ((await getSettings()).deskMarking === "face") {
    throw new AttendanceRefusedError("cards_off", "Teachers are marked by face here, not by card. Look into the box, or mark by hand from the list.");
  }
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
  const teacherId = cred.user.teacherAccount?.teacherId;
  if (!teacherId) {
    throw new AttendanceRefusedError("not_a_teacher", `${cred.user.name}'s card is not linked to a teacher.`);
  }
  const teacher = await teacherOnTimetable(teacherId, cred.user.name);
  return markArrival(
    { id: teacherId, key: teacher.id, name: teacher.name, person: cred.user.name, accountActive: cred.user.isActive },
    now,
    code.trim().startsWith(`${QR_PREFIX}:`) ? "SCAN" : "TYPED_CODE",
    { actorUserId },
  );
}

/**
 * The published timetable's entry for a teacher of the master list, through the
 * timetable ids recorded for them (TeacherKey). Refuses a teacher who has left.
 */
export async function teacherOnTimetable(teacherId: string, person: string): Promise<Teacher> {
  const tt = await publishedTimetable();
  if (!tt) throw new AttendanceRefusedError("none_published", "No timetable is published, so there is no list of teachers to mark.");
  const row = await prisma.teacher.findUnique({ where: { id: teacherId }, select: { status: true } });
  if (row?.status === "LEFT") {
    throw new AttendanceRefusedError("teacher_left", `${person} is marked as having left, so they cannot be marked in.`);
  }
  const links = await linkKeys(tt.config.teachers.map((t) => t.id));
  const teacher = tt.config.teachers.find((t) => links.get(t.id) === teacherId);
  if (!teacher) {
    throw new AttendanceRefusedError("not_on_timetable", `${person} is not a teacher on the published timetable.`);
  }
  return teacher;
}

/** Who is arriving: the timetable teacher, the person's name, and whether their account is on. */
export type ArrivalTeacher = {
  /** The master list's Teacher id. */
  id: string;
  /** The published timetable's id for them. */
  key: string;
  name: string;
  person: string;
  /** False when the teacher's sign-in account is switched off; true when on or when they have none. */
  accountActive: boolean;
};

export type ArrivalExtra = {
  actorUserId?: string;
  /** FACE marks: how sure the kiosk was, which kiosk, and whether the time came from its own clock. */
  faceScore?: number;
  deviceId?: string;
  timeFromKiosk?: boolean;
};

/**
 * Mark a teacher in at `at`, graded against that day's times. Shared by the
 * card and the face paths: one mark per teacher per day, a second arrival
 * changes nothing and says when the first was. Refuses a teacher whose account
 * is switched off.
 */
export async function markArrival(
  teacher: ArrivalTeacher,
  at: Date,
  method: Exclude<AttendanceMethod, "BY_HAND">,
  extra: ArrivalExtra = {},
): Promise<ScanResult> {
  if (!teacher.accountActive) {
    throw new AttendanceRefusedError(
      "account_off",
      `${teacher.person}'s account is switched off, so they cannot be marked in this way. Mark them by hand from the list if they are still teaching.`,
    );
  }
  const date = localDate(at);
  const where = { date_teacherId: { date, teacherId: teacher.id } };
  const existing = await prisma.attendanceMark.findUnique({ where });
  if (existing) return scanResult("already", existing);

  const graded = gradeArrival(clockTime(at), await timesFor(date));
  try {
    const mark = await prisma.attendanceMark.create({
      data: {
        date,
        teacherKey: teacher.key,
        teacherId: teacher.id,
        teacherName: teacher.name,
        status: graded.status,
        minutesLate: graded.minutesLate,
        arrivedAt: at,
        method,
        markedByUserId: extra.actorUserId ?? null,
        faceScore: extra.faceScore ?? null,
        deviceId: extra.deviceId ?? null,
        timeFromKiosk: extra.timeFromKiosk ?? false,
      },
    });
    return scanResult("marked", mark);
  } catch (err) {
    // Two arrivals of one teacher in the same instant: the second finds the first.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      const first = await prisma.attendanceMark.findUniqueOrThrow({ where });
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
  const today = localDate(now);
  const date = input.date ?? today;
  checkDate(date);
  if (input.at !== undefined && !TIME_RE.test(input.at)) throw new ValidationError("at must be a time like 09:05");

  const tt = await publishedTimetable();
  if (!tt) throw new AttendanceRefusedError("none_published", "No timetable is published, so there is no list of teachers to mark.");
  const teacher = findTeacher(tt, input.teacherKey);
  if (!teacher) throw new NotFoundError("Teacher", input.teacherKey);
  const teacherId = await teacherIdFor(teacher.id, teacher.name);
  const left = await prisma.teacher.findUnique({ where: { id: teacherId }, select: { leftOn: true } });
  if (left?.leftOn && date >= left.leftOn.toISOString().slice(0, 10)) {
    throw new AttendanceRefusedError("teacher_left", `${teacher.name} left on ${left.leftOn.toISOString().slice(0, 10)}, so they cannot be marked for this day.`);
  }
  // Days ahead are planned through Leave; a mark is only ever for a day that has begun.
  if (date > today) throw new ValidationError("That day has not come yet. Leave for days ahead is asked for and approved under Leave.");

  // One mark per person a day, whichever of their timetable ids it came in under.
  const where = { date_teacherId: { date, teacherId } };
  const before = await prisma.attendanceMark.findUnique({ where });

  if (input.status === "not_in") {
    // deleteMany: two people clearing at once both succeed.
    if (before) await prisma.attendanceMark.deleteMany({ where: { date, teacherId } });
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
    const at = input.at ?? (date === today ? clockTime(now) : null);
    if (!at) throw new ValidationError("Give the time they arrived");
    if (date === today && at > clockTime(now)) throw new ValidationError(`${at} is later than now (${clockTime(now)}). Give the time they actually arrived.`);
    const [y, mo, d] = date.split("-").map(Number);
    const [h, mi] = at.split(":").map(Number);
    arrivedAt = new Date(y, mo - 1, d, h, mi);
    const graded = gradeArrival(at, await timesFor(date));
    status = input.status ? STATUS_IN[input.status] : graded.status;
    // The office calling someone on time (a broken-down bus) means no late minutes either.
    minutesLate = status === "ON_TIME" ? 0 : graded.minutesLate;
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
  await prisma.attendanceMark.upsert({ where, create: { date, teacherKey: teacher.id, teacherId, ...data }, update: data });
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
  if (change.date || !inForce.changedForDay) await regrade(affected, inForce, current);

  await recordAudit({
    action: "attendance.settings",
    actorUserId,
    detail: { scope: change.date ? `day ${change.date}` : "standing", reset: !!change.reset, ...next },
  });
  return dayView(affected, now);
}

async function regrade(date: string, times: Times, was: Times) {
  const marks = await prisma.attendanceMark.findMany({ where: { date, status: { not: "ON_LEAVE" }, arrivedAt: { not: null } } });
  for (const m of marks) {
    const at = clockTime(m.arrivedAt!);
    // A hand mark the old times would not have given is the office's own call: leave it.
    if (m.method === "BY_HAND" && gradeArrival(at, was).status !== m.status) continue;
    const graded = gradeArrival(at, times);
    if (graded.status !== m.status || graded.minutesLate !== m.minutesLate) {
      await prisma.attendanceMark.update({ where: { id: m.id }, data: graded });
    }
  }
}
