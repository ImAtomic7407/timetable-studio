import { Prisma, type StudentMarkHow } from "@prisma/client";
import { cellKey, rollFromStudentCode, type Timetable } from "@core";
import { prisma } from "../db/client.js";
import { checkDate, classesOn, clockTime, localDate, publishedTimetable, weekdayOf } from "./attendance.js";
import { publishedClassNames } from "./classCatalog.js";
import { teacherOfUser } from "./leave.js";
import { recordAudit } from "./audit.js";
import { notifyLater } from "./notifyMany.js";
import { badCodeCounter } from "./badCodes.js";
import { ForbiddenError, NotFoundError, ServiceError, ValidationError } from "./errors.js";
import { passIsGood, readPass } from "./studentPass.js";
import { getPhoto, withPhotos, type Photo } from "./studentPhotos.js";
import { photoVersion } from "./thumbs.js";

/**
 * Student attendance, class by class (docs/design-class-attendance.md).
 *
 * One sheet per class meeting (a class, a period, a day). Every student placed
 * in the class that day is on it from the start, absent; the teacher scans each
 * student's signed QR code (studentPass.ts) during the class, and sees the
 * student's photo, full name and father's name with each scan. The teacher who
 * took the class can change a mark by hand until 48 hours after it ended; after
 * that the sheet is kept as it is.
 *
 * Who took the class is the published timetable's teacher for that cell, or the
 * cover teacher while a cover is in place. It is always worked out here from
 * the signed-in account, never taken from what the app sends.
 */

/** How early before a period starts its sheet can be opened and codes scanned. */
const EARLY_MINUTES = 5;
/** How long after a period ends codes can still be scanned (the last few in the queue). */
const SCAN_LATE_MINUTES = 10;
/** How long after a class ends its marks can be changed by hand, or a missed class opened. */
export const EDIT_HOURS = 48;
/** Wrong codes (forged, replaced, from before signing) one teacher may scan in ten minutes. */
const badCodes = badCodeCounter(10, 10 * 60 * 1000);

const minutesOf = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};
/** The day `n` days before a "YYYY-MM-DD". */
const daysBefore = (date: string, n: number) => {
  const [y, m, d] = date.split("-").map(Number);
  return localDate(new Date(y, m - 1, d - n));
};
const dbDay = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
/** The moment a class day and "HH:MM" stand for, in college time. */
const at = (date: string, hhmm: string) => {
  const [y, m, d] = date.split("-").map(Number);
  const [h, min] = (hhmm || "00:00").split(":").map(Number);
  return new Date(y, m - 1, d, h, min);
};
const MIN = 60 * 1000;
/** Codes can be scanned from 5 minutes before the class until 10 minutes after it. */
const scanWindow = (date: string, startsAt: string, endsAt: string) => ({
  from: new Date(at(date, startsAt).getTime() - EARLY_MINUTES * MIN),
  to: new Date(at(date, endsAt || startsAt).getTime() + SCAN_LATE_MINUTES * MIN),
});
/** Marks can be changed by hand until 48 hours after the class ended. */
export const editableUntil = (date: string, startsAt: string, endsAt: string) =>
  new Date(at(date, endsAt || startsAt).getTime() + EDIT_HOURS * 60 * MIN);

// ---- Shapes ------------------------------------------------------------------------

export type Counts = { present: number; total: number };

/** One class meeting of the teacher's, taken or not. */
export type MeetingOut = {
  date: string;
  period: number;
  classId: string;
  className: string;
  subjectName: string;
  startsAt: string;
  endsAt: string;
  roomName: string | null;
  /** Taken as cover for another teacher. */
  cover: boolean;
  /** The sheet, once attendance was taken. */
  sheet: ({ id: string } & Counts) | null;
  /** Attendance can be started now (the sheet itself can always be opened once it exists). */
  canOpen: boolean;
  /** Why the teacher cannot take this class: not marked in that day, on leave, or in only after it ended. */
  away: Away | null;
  /** The teacher's own class, but another teacher holds the cover on it: theirs to take. */
  coveredBy: string | null;
  /** Another teacher's register is on this class (a cover, or one since handed back). */
  takenBy: string | null;
};

export type Away = "not_in" | "on_leave" | "came_after";

export type SheetStudentOut = {
  studentId: string;
  rollNo: string;
  name: string;
  phone: string | null;
  hasPhoto: boolean;
  present: boolean;
  how: "scan" | "by_hand" | null;
  markedAt: string | null;
};

export type SheetOut = {
  id: string;
  date: string;
  period: number;
  classId: string;
  className: string;
  subjectName: string;
  teacherName: string;
  startsAt: string;
  endsAt: string;
  streamCode: string;
  /** Codes can be scanned now (the class is on). */
  canScan: boolean;
  /** Marks can be changed by hand until this moment (48 hours after the class). */
  editableUntil: string;
  canEdit: boolean;
  /** Why the teacher may not scan or change marks today (not marked in, on leave, in after the class); null when in. */
  away: Away | null;
  students: SheetStudentOut[];
} & Counts;

/** One past sheet in the Attendance tab's list. */
export type SheetRowOut = {
  id: string;
  date: string;
  period: number;
  classId: string;
  className: string;
  subjectName: string;
  streamCode: string;
  startsAt: string;
  endsAt: string;
  canEdit: boolean;
} & Counts;

export type ScanOut = {
  /**
   * marked / already: on this sheet. not_in_class: a good code of another class's student.
   * forged: a signature the server never made. old: a code replaced by a newer one.
   * unsigned: a code from before codes were signed. unknown: no such roll number.
   */
  result: "marked" | "already" | "not_in_class" | "forged" | "old" | "unsigned" | "unknown" | "not_a_code";
  /**
   * The student the code belongs to. Father's name and photo only for a student
   * on this sheet: what the teacher checks against the face in front of them.
   */
  student: { studentId: string; rollNo: string; name: string; fatherName: string | null; phone: string | null; hasPhoto: boolean; className: string | null } | null;
} & Counts;

// ---- Who took which class -------------------------------------------------------------

async function teacherOrRefuse(userId: string, tt: Timetable | null) {
  const teacher = await teacherOfUser(userId, tt);
  if (!tt || !teacher) throw new ForbiddenError("Only a teacher with classes on the timetable can take attendance");
  return teacher;
}

type Slot = Omit<MeetingOut, "sheet" | "canOpen" | "away" | "takenBy">;

// ---- Is the teacher in? ----------------------------------------------------------------

type DayMark = { status: string; arrivedAt: Date | null } | null;

/** Only a teacher who is in takes a class: marked in that day (desk or office), not on leave, and in before the class ended. */
function awayFrom(mark: DayMark, date: string, endsAt: string): Away | null {
  if (!mark) return "not_in";
  if (mark.status === "ON_LEAVE") return "on_leave";
  if (mark.arrivedAt && endsAt && mark.arrivedAt >= at(date, endsAt)) return "came_after";
  return null;
}

const AWAY_TEXT: Record<Away, string> = {
  not_in: "You are not marked in today. Mark in at the attendance desk first.",
  on_leave: "You are on leave this day, so this class's attendance is closed to you.",
  came_after: "You were marked in after this class ended.",
};

async function awayOn(teacherKey: string, date: string, endsAt: string): Promise<Away | null> {
  const mark = await prisma.attendanceMark.findUnique({ where: { date_teacherKey: { date, teacherKey } }, select: { status: true, arrivedAt: true } });
  return awayFrom(mark, date, endsAt);
}

async function assertIn(teacherKey: string, date: string, endsAt: string) {
  const away = await awayOn(teacherKey, date, endsAt);
  if (away) throw new ServiceError(AWAY_TEXT[away], 403, away);
}

/** A teacher's class meetings on one day: their own (one covered by someone else names them) and the ones they cover. */
async function meetingsOn(tt: Timetable, teacherKey: string, date: string): Promise<Slot[]> {
  const day = weekdayOf(date);
  if (!day) return [];
  const covers = await prisma.coverAssignment.findMany({ where: { date, releasedAt: null } });
  const coveredAway = new Map(covers.filter((c) => c.coverKey !== teacherKey).map((c) => [`${c.sectionId}|${c.period}`, c.coverName]));
  const all = classesOn(tt, day);
  const out: Slot[] = [];
  for (const c of all.get(teacherKey) ?? []) {
    const coveredBy = coveredAway.get(`${c.sectionId}|${c.period}`) ?? null;
    out.push({ date, period: c.period, classId: c.sectionId, className: c.sectionName, subjectName: c.subjectName, startsAt: c.start, endsAt: c.end, roomName: c.roomName, cover: false, coveredBy });
  }
  for (const cv of covers.filter((c) => c.coverKey === teacherKey)) {
    const own = all.get(cv.absentKey)?.find((c) => c.period === cv.period && c.sectionId === cv.sectionId);
    if (!own || out.some((o) => o.period === cv.period && o.classId === cv.sectionId)) continue;
    out.push({ date, period: own.period, classId: own.sectionId, className: own.sectionName, subjectName: own.subjectName, startsAt: own.start, endsAt: own.end, roomName: own.roomName, cover: true, coveredBy: null });
  }
  return out.sort((a, b) => a.period - b.period || a.className.localeCompare(b.className));
}

/** Whether attendance for a meeting may be started at `now`: from 5 minutes before it until 48 hours after it ended. */
export function openableAt(date: string, startsAt: string, endsAt: string, now: Date): boolean {
  const today = localDate(now);
  if (date > today) return false;
  if (date === today && startsAt && minutesOf(clockTime(now)) < minutesOf(startsAt) - EARLY_MINUTES) return false;
  return now <= editableUntil(date, startsAt, endsAt);
}

/**
 * A write the phone kept and sent later (`madeAt`, already corrected for the phone's clock) is
 * judged on when it was made, but never after the 48 hours are over on the server's own clock.
 */
function assertNotTooLate(sheet: { date: string; startsAt: string; endsAt: string }, now: Date, madeAt: Date | undefined) {
  if (madeAt && now > editableUntil(sheet.date, sheet.startsAt, sheet.endsAt)) {
    throw new ServiceError(`Marks can be changed for ${EDIT_HOURS} hours after the class. Ask the office to change this one.`, 422, "sheet_closed");
  }
}

/** A mark changed on the server after the phone made its own is not overwritten. */
async function assertNotChangedSince(row: { markedAt: Date | null; markedByUserId: string | null }, madeAt: Date) {
  if (!row.markedAt || row.markedAt <= madeAt) return;
  const by = row.markedByUserId ? (await prisma.user.findUnique({ where: { id: row.markedByUserId }, select: { name: true } }))?.name : null;
  throw new ServiceError(`Not applied: changed by ${by ?? "someone"} at ${clockTime(row.markedAt)}`, 409, "changed_since");
}

async function countsOf(sheetIds: string[]): Promise<Map<string, Counts>> {
  const rows = sheetIds.length
    ? await prisma.studentAttendance.groupBy({ by: ["sheetId", "present"], where: { sheetId: { in: sheetIds } }, _count: { _all: true } })
    : [];
  const out = new Map<string, Counts>(sheetIds.map((id) => [id, { present: 0, total: 0 }]));
  for (const r of rows) {
    const c = out.get(r.sheetId)!;
    c.total += r._count._all;
    if (r.present) c.present += r._count._all;
  }
  return out;
}

/**
 * The signed-in teacher's class meetings over the last `days` days and today,
 * newest first, each with its sheet's counts once taken. A sheet whose class is
 * no longer on the timetable (it changed since) still shows, from its copies.
 */
export async function myMeetings(userId: string, days = 14, now = new Date()): Promise<{ today: string; meetings: MeetingOut[] }> {
  const tt = await publishedTimetable();
  const teacher = await teacherOrRefuse(userId, tt);
  const span = Math.min(Math.max(Math.trunc(days) || 14, 1), 60);
  const today = localDate(now);
  const from = daysBefore(today, span - 1);

  const slots: Slot[] = [];
  for (let i = 0; i < span; i++) slots.push(...(await meetingsOn(tt!, teacher.id, daysBefore(today, i))));

  const sheets = await prisma.classAttendance.findMany({ where: { teacherKey: teacher.id, date: { gte: from, lte: today } } });
  const counts = await countsOf(sheets.map((s) => s.id));
  const names = await publishedClassNames();
  const classIdOf = new Map([...names].map(([sectionDbId, n]) => [sectionDbId, n.classId]));
  const keyOf = (s: { date: string; period: number; sectionId: string; classId: string }) => `${s.date}|${s.period}|${classIdOf.get(s.sectionId) ?? s.classId}`;
  const sheetAt = new Map(sheets.map((s) => [keyOf(s), s]));
  // Registers another teacher took on these classes: the class is theirs, and the card says who.
  const mine = new Set([teacher.id, ...(await myKeys(userId))]);
  const others = await prisma.classAttendance.findMany({
    where: { date: { gte: from, lte: today }, period: { in: [...new Set(slots.map((m) => m.period))] } },
    select: { date: true, period: true, sectionId: true, classId: true, teacherKey: true, teacherName: true },
  });
  const takenByAt = new Map(others.filter((s) => !mine.has(s.teacherKey)).map((s) => [keyOf(s), s.teacherName]));

  const marks = await prisma.attendanceMark.findMany({ where: { teacherKey: teacher.id, date: { gte: from, lte: today } }, select: { date: true, status: true, arrivedAt: true } });
  const markOn = new Map(marks.map((k) => [k.date, k]));

  const out: MeetingOut[] = slots.map((m) => {
    const key = `${m.date}|${m.period}|${m.classId}`;
    const s = sheetAt.get(key);
    sheetAt.delete(key);
    const away = awayFrom(markOn.get(m.date) ?? null, m.date, m.endsAt);
    const takenBy = s ? null : takenByAt.get(key) ?? null;
    const someoneElse = !!(m.coveredBy || takenBy);
    return { ...m, sheet: s ? { id: s.id, ...counts.get(s.id)! } : null, canOpen: !away && !someoneElse && openableAt(m.date, m.startsAt, m.endsAt, now), away, takenBy };
  });
  for (const s of sheetAt.values()) {
    out.push({
      date: s.date, period: s.period, classId: s.classId, className: s.className, subjectName: s.subjectName,
      startsAt: s.startsAt, endsAt: s.endsAt, roomName: null, cover: false, coveredBy: null, takenBy: null,
      sheet: { id: s.id, ...counts.get(s.id)! }, canOpen: false, away: awayFrom(markOn.get(s.date) ?? null, s.date, s.endsAt),
    });
  }
  out.sort((a, b) => b.date.localeCompare(a.date) || a.period - b.period || a.className.localeCompare(b.className));
  return { today, meetings: out };
}

// ---- A sheet ------------------------------------------------------------------------

/** Students placed in a catalogue class on a day. A move or leaving counts from its own day. */
async function placedOn(sectionDbId: string, date: string): Promise<string[]> {
  const d = dbDay(date);
  const rows = await prisma.studentPlacement.findMany({
    where: { sectionId: sectionDbId, fromDay: { lte: d }, OR: [{ toDay: null }, { toDay: { gt: d } }] },
    select: { studentId: true },
  });
  return [...new Set(rows.map((r) => r.studentId))];
}

async function sheetOut(id: string, now = new Date()): Promise<SheetOut> {
  const s = await prisma.classAttendance.findUnique({
    where: { id },
    include: {
      section: { select: { stream: { select: { code: true } } } },
      students: { include: { student: { select: { rollNo: true, name: true, phone: true } } } },
    },
  });
  if (!s) throw new NotFoundError("Attendance sheet", id);
  const photos = await withPhotos(s.students.map((r) => r.studentId));
  const until = editableUntil(s.date, s.startsAt, s.endsAt);
  const scan = scanWindow(s.date, s.startsAt, s.endsAt);
  // Scanning and changing marks need the teacher in that day (assertIn); say so here, so the switches are not live only to be refused.
  const away = await awayOn(s.teacherKey, s.date, s.endsAt);
  const students = s.students
    .map((r): SheetStudentOut => ({
      studentId: r.studentId,
      rollNo: r.student.rollNo,
      name: r.student.name,
      phone: r.student.phone,
      hasPhoto: photos.has(r.studentId),
      present: r.present,
      how: r.how === "SCAN" ? "scan" : r.how === "BY_HAND" ? "by_hand" : null,
      markedAt: r.markedAt?.toISOString() ?? null,
    }))
    .sort((a, b) => a.rollNo.localeCompare(b.rollNo));
  return {
    id: s.id, date: s.date, period: s.period, classId: s.classId, className: s.className, subjectName: s.subjectName,
    teacherName: s.teacherName, startsAt: s.startsAt, endsAt: s.endsAt, streamCode: s.section.stream.code,
    canScan: !away && now >= scan.from && now <= scan.to, editableUntil: until.toISOString(), canEdit: !away && now <= until, away, students,
    present: students.filter((x) => x.present).length, total: students.length,
  };
}

/**
 * Every timetable name the signed-in account's teacher has been known by: their
 * sheets stay theirs when a new timetable gives them a new id.
 */
async function myKeys(userId: string): Promise<string[]> {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: { teacherAccount: { select: { teacher: { select: { keys: { select: { key: true } } } } } } },
  });
  return u?.teacherAccount?.teacher.keys.map((k) => k.key) ?? [];
}

/** The sheet, if the signed-in teacher is the one who took the class. */
async function ownSheet(userId: string, id: string) {
  const sheet = await prisma.classAttendance.findUnique({ where: { id } });
  if (!sheet) throw new NotFoundError("Attendance sheet", id);
  if (!(await myKeys(userId)).includes(sheet.teacherKey)) throw new ForbiddenError(`Only ${sheet.teacherName} can see or change this class's attendance`);
  return sheet;
}

const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

/**
 * Start (or come back to) attendance for one class meeting. Makes the sheet the
 * first time, and each time adds any student placed in the class that day since.
 */
export async function openSheet(userId: string, input: { date: string; period: number; classId: string }, now = new Date(), madeAt?: Date): Promise<SheetOut> {
  checkDate(input.date);
  if (!Number.isInteger(input.period) || input.period < 1) throw new ValidationError("period must be a whole number from 1");
  const tt = await publishedTimetable();
  const teacher = await teacherOrRefuse(userId, tt);

  const day = weekdayOf(input.date);
  const cell = day ? tt!.cells[cellKey(input.classId, day, input.period)] : undefined;
  if (!day || !cell?.subjectId || !cell.teacherId) throw new NotFoundError("Class", `${input.classId} period ${input.period} on ${input.date}`);
  const cover = await prisma.coverAssignment.findFirst({
    where: { date: input.date, period: input.period, sectionId: input.classId, releasedAt: null },
    orderBy: { createdAt: "desc" },
  });
  const takerKey = cover?.coverKey ?? cell.teacherId;
  if (takerKey !== teacher.id) {
    const who = cover?.coverName ?? tt!.config.teachers.find((t) => t.id === takerKey)?.name ?? "another teacher";
    throw new ForbiddenError(`This class is ${who}'s, so only they can take its attendance`);
  }
  const periodSlot = tt!.config.grid.periods.find((p) => p.n === input.period);
  await assertIn(teacher.id, input.date, periodSlot?.end ?? "");

  const names = await publishedClassNames();
  const sectionDbId = [...names].find(([, n]) => n.classId === input.classId)?.[0];
  if (!sectionDbId) throw new ValidationError("This class is not in the student list yet. Ask the office to add it.");

  const where = { date_period_sectionId: { date: input.date, period: input.period, sectionId: sectionDbId } };
  let sheet = await prisma.classAttendance.findUnique({ where });
  if (sheet && sheet.teacherKey !== teacher.id) throw new ForbiddenError(`${sheet.teacherName} has already taken this class's attendance`);
  if (!sheet) {
    const slot = tt!.config.grid.periods.find((p) => p.n === input.period);
    const when = madeAt ?? now;
    if (!openableAt(input.date, slot?.start ?? "", slot?.end ?? "", when) || (madeAt && now > editableUntil(input.date, slot?.start ?? "", slot?.end ?? ""))) {
      throw new ValidationError(when < at(input.date, slot?.start ?? "")
        ? "This class has not started yet"
        : `Attendance can be taken up to ${EDIT_HOURS} hours after a class ends`);
    }
    try {
      sheet = await prisma.classAttendance.create({
        data: {
          date: input.date,
          period: input.period,
          sectionId: sectionDbId,
          classId: input.classId,
          className: tt!.config.sections.find((s) => s.id === input.classId)?.name ?? input.classId,
          subjectName: tt!.config.subjects.find((s) => s.id === cell.subjectId)?.name ?? cell.subjectId,
          teacherKey: teacher.id,
          teacherName: teacher.name,
          startsAt: slot?.start ?? "",
          endsAt: slot?.end ?? "",
          openedByUserId: userId,
          offline: madeAt !== undefined,
        },
      });
    } catch (e) {
      // Opened at the same moment on two phones: use the one that won.
      if (!isUnique(e)) throw e;
      sheet = await prisma.classAttendance.findUniqueOrThrow({ where });
    }
  }

  const students = await placedOn(sectionDbId, input.date);
  if (students.length) {
    await prisma.studentAttendance.createMany({ data: students.map((studentId) => ({ sheetId: sheet!.id, studentId })), skipDuplicates: true });
  }
  return sheetOut(sheet.id, now);
}

export async function getSheet(userId: string, id: string, now = new Date()): Promise<SheetOut> {
  await ownSheet(userId, id);
  return sheetOut(id, now);
}

async function countsOne(sheetId: string): Promise<Counts> {
  return (await countsOf([sheetId])).get(sheetId)!;
}

export function resetScanLimits() {
  badCodes.reset();
}
const tooManyBad = badCodes.tooMany;
const noteBad = badCodes.note;

/**
 * A scanned code: mark that student present if they are on this sheet. Only
 * while the class is on, only a code the server signed and has not replaced.
 * A wrong code is written to the audit log (it may be a friend's copy), and a
 * teacher who scans many in a row is slowed down.
 */
export async function scan(userId: string, id: string, code: string, now = new Date(), madeAt?: Date): Promise<ScanOut> {
  const sheet = await ownSheet(userId, id);
  assertNotTooLate(sheet, now, madeAt);
  await assertIn(sheet.teacherKey, sheet.date, sheet.endsAt);
  const window = scanWindow(sheet.date, sheet.startsAt, sheet.endsAt);
  const when = madeAt ?? now;
  if (when < window.from || when > window.to) {
    throw new ServiceError(
      `Codes can be scanned from ${EARLY_MINUTES} minutes before the class until ${SCAN_LATE_MINUTES} minutes after it. Mark students by hand instead.`,
      422, "scan_closed");
  }
  if (tooManyBad(userId, now.getTime())) {
    throw new ServiceError("Too many wrong codes in a row. Wait a few minutes, or mark students by hand.", 429, "too_many_wrong_codes");
  }
  const counts = async () => countsOne(id);
  const read = readPass(String(code ?? ""));
  if (read.kind === "none") return { result: "not_a_code", student: null, ...(await counts()) };

  const s = await prisma.student.findUnique({
    where: { rollNo: read.rollNo },
    select: {
      id: true, rollNo: true, name: true, fatherName: true, phone: true, codeIssue: true,
      section: { select: { yearNumber: true, label: true, stream: { select: { code: true } } } },
    },
  });
  if (!s) return { result: "unknown", student: null, ...(await counts()) };
  const className = `${s.section.stream.code} ${s.section.yearNumber} ${s.section.label}`;
  const named = { studentId: s.id, rollNo: s.rollNo, name: s.name, fatherName: null, phone: null, hasPhoto: false, className };

  const result = read.kind === "unsigned" ? "unsigned"
    : passIsGood(read, s.codeIssue) ? null
    : s.codeIssue > 1 && Array.from({ length: Math.min(s.codeIssue - 1, 20) }, (_, i) => s.codeIssue - 1 - i).some((n) => passIsGood(read, n)) ? "old"
    : "forged";
  if (result) {
    noteBad(userId, now.getTime());
    await recordAudit({
      action: "class_attendance.wrong_code",
      actorUserId: userId,
      targetType: "class_attendance",
      targetId: sheet.id,
      detail: { date: sheet.date, period: sheet.period, className: sheet.className, rollNo: s.rollNo, result },
    });
    return { result, student: named, ...(await counts()) };
  }

  const row = await prisma.studentAttendance.findUnique({ where: { sheetId_studentId: { sheetId: sheet.id, studentId: s.id } } });
  if (!row) return { result: "not_in_class", student: named, ...(await counts()) };
  const hasPhoto = (await withPhotos([s.id])).has(s.id);
  const who = { ...named, fatherName: s.fatherName, phone: s.phone, hasPhoto };
  if (row.present) return { result: "already", student: who, ...(await counts()) };
  if (madeAt) await assertNotChangedSince(row, madeAt);
  await prisma.studentAttendance.update({ where: { id: row.id }, data: { present: true, how: "SCAN", markedAt: when, markedByUserId: userId } });
  if (madeAt) await prisma.classAttendance.update({ where: { id: sheet.id }, data: { offline: true } });
  if (!row.markedAt) tellPresent(s.id, sheet);
  return { result: "marked", student: who, ...(await counts()) };
}

/** The first present mark on a register tells the student; a changed mark does not tell again. */
function tellPresent(studentId: string, sheet: { subjectName: string; period: number }) {
  notifyLater(
    async () => (await prisma.studentAccount.findMany({ where: { studentId }, select: { userId: true } })).map((a) => a.userId),
    { kind: "attendance.present", title: `Marked present in ${sheet.subjectName}, period ${sheet.period}` },
  );
}

/** A student's photo, for the teacher of a sheet the student is on. */
export async function photoForSheet(userId: string, id: string, studentId: string): Promise<Photo> {
  const sheet = await ownSheet(userId, id);
  const row = await prisma.studentAttendance.findUnique({ where: { sheetId_studentId: { sheetId: sheet.id, studentId } }, select: { id: true } });
  if (!row) throw new NotFoundError("Student on this sheet", studentId);
  return getPhoto(studentId);
}

/** The teacher who took the class changes one student's mark, until 48 hours after the class. Goes to the audit log. */
export async function setMark(userId: string, id: string, studentId: string, present: boolean, now = new Date(), madeAt?: Date) {
  const sheet = await ownSheet(userId, id);
  if (typeof present !== "boolean") throw new ValidationError("present must be true or false");
  if (now > editableUntil(sheet.date, sheet.startsAt, sheet.endsAt)) {
    throw new ServiceError(`Marks can be changed for ${EDIT_HOURS} hours after the class. Ask the office to change this one.`, 422, "sheet_closed");
  }
  await assertIn(sheet.teacherKey, sheet.date, sheet.endsAt);
  const row = await prisma.studentAttendance.findUnique({
    where: { sheetId_studentId: { sheetId: sheet.id, studentId } },
    include: { student: { select: { rollNo: true, name: true } } },
  });
  if (!row) throw new NotFoundError("Student on this sheet", studentId);
  if (row.present !== present) {
    if (madeAt) await assertNotChangedSince(row, madeAt);
    const how: StudentMarkHow = "BY_HAND";
    await prisma.studentAttendance.update({ where: { id: row.id }, data: { present, how, markedAt: madeAt ?? now, markedByUserId: userId } });
    if (madeAt) await prisma.classAttendance.update({ where: { id: sheet.id }, data: { offline: true } });
    if (present && !row.markedAt) tellPresent(studentId, sheet);
    await recordAudit({
      action: "class_attendance.mark",
      actorUserId: userId,
      targetType: "class_attendance",
      targetId: sheet.id,
      detail: { date: sheet.date, period: sheet.period, className: sheet.className, rollNo: row.student.rollNo, present },
    });
  }
  return sheetOut(sheet.id, now);
}

// ---- Past sheets ----------------------------------------------------------------------

export type SheetQuery = { stream?: string; classId?: string; before?: string; limit?: number };

/**
 * Every sheet the signed-in teacher took, newest class first, a page at a time
 * (`before` is the last row's id), narrowed to one stream or one class. With the
 * classes they have sheets for, for the filter lists.
 */
export async function mySheets(userId: string, q: SheetQuery = {}, now = new Date()): Promise<{
  items: SheetRowOut[];
  classes: { classId: string; className: string; streamCode: string }[];
}> {
  const keys = await myKeys(userId);
  if (!keys.length) throw new ForbiddenError("Only a teacher can see class attendance");
  const limit = Math.min(Math.max(Math.trunc(q.limit ?? 50) || 50, 1), 100);
  const mine = { teacherKey: { in: keys } };
  const where: Prisma.ClassAttendanceWhereInput = {
    ...mine,
    ...(q.stream ? { section: { stream: { code: q.stream } } } : {}),
    ...(q.classId ? { classId: q.classId } : {}),
  };
  const rows = await prisma.classAttendance.findMany({
    where,
    orderBy: [{ date: "desc" }, { startsAt: "desc" }, { id: "desc" }],
    take: limit,
    ...(q.before ? { cursor: { id: q.before }, skip: 1 } : {}),
    include: { section: { select: { stream: { select: { code: true } } } } },
  });
  const counts = await countsOf(rows.map((r) => r.id));
  const items = rows.map((r): SheetRowOut => ({
    id: r.id, date: r.date, period: r.period, classId: r.classId, className: r.className, subjectName: r.subjectName,
    streamCode: r.section.stream.code, startsAt: r.startsAt, endsAt: r.endsAt,
    canEdit: now <= editableUntil(r.date, r.startsAt, r.endsAt), ...counts.get(r.id)!,
  }));

  const all = await prisma.classAttendance.findMany({
    where: mine, distinct: ["classId"], orderBy: [{ classId: "asc" }, { date: "desc" }],
    select: { classId: true, className: true, section: { select: { stream: { select: { code: true } } } } },
  });
  const classes = all
    .map((c) => ({ classId: c.classId, className: c.className, streamCode: c.section.stream.code }))
    .sort((a, b) => a.streamCode.localeCompare(b.streamCode) || a.className.localeCompare(b.className));
  return { items, classes };
}

// ---- Class lists for the phone's data pack -------------------------------------------

export type RosterStudent = { id: string; rollNo: string; name: string; fatherName: string | null; phone: string | null; photo: string | null };
export type RosterClass = { classId: string; className: string; students: RosterStudent[] };

/**
 * Every class the signed-in teacher may take attendance for: each class they
 * teach on the published timetable (marked before or not), plus the classes they
 * cover today or on a later day. The same owner rule as `openSheet` (the
 * timetable's teacher, or the cover teacher). Each class lists its CURRENT
 * students only: someone who left or passed out is not on it. Only what a
 * teacher already sees on a sheet: the student's own phone (as on a sheet row), but no parent phone, email or private field.
 */
export async function myClassRosters(userId: string, now = new Date()): Promise<RosterClass[]> {
  const tt = await publishedTimetable();
  const teacher = await teacherOrRefuse(userId, tt);
  const ids = new Set<string>();
  for (const [key, cell] of Object.entries(tt!.cells)) {
    if (cell?.teacherId === teacher.id && cell.subjectId) ids.add(key.split("|")[0]);
  }
  const covers = await prisma.coverAssignment.findMany({ where: { coverKey: teacher.id, releasedAt: null, date: { gte: localDate(now) } }, select: { sectionId: true } });
  for (const c of covers) ids.add(c.sectionId);

  const names = await publishedClassNames();
  const dbIdOf = new Map([...names].map(([dbId, n]) => [n.classId, dbId]));
  const wanted = [...ids].filter((id) => dbIdOf.has(id));
  const rows = wanted.length
    ? await prisma.student.findMany({
        where: { status: "ACTIVE", sectionId: { in: wanted.map((id) => dbIdOf.get(id)!) } },
        orderBy: { rollNo: "asc" },
        select: { id: true, rollNo: true, name: true, fatherName: true, phone: true, sectionId: true, photo: { select: { updatedAt: true } } },
      })
    : [];
  const bySection = new Map<string, RosterStudent[]>();
  for (const r of rows) {
    const list = bySection.get(r.sectionId) ?? bySection.set(r.sectionId, []).get(r.sectionId)!;
    list.push({ id: r.id, rollNo: r.rollNo, name: r.name, fatherName: r.fatherName, phone: r.phone, photo: r.photo ? photoVersion(r.photo.updatedAt) : null });
  }
  return wanted
    .map((classId) => ({ classId, className: names.get(dbIdOf.get(classId)!)!.className, students: bySection.get(dbIdOf.get(classId)!) ?? [] }))
    .sort((a, b) => a.className.localeCompare(b.className));
}
