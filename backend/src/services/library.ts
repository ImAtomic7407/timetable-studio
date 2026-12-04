import { Prisma, StudentStatus, type LibraryVisit } from "@prisma/client";
import { dayTotal, durationText, monthName, monthOf, monthsFrom, nextMonth as nextMonthOf, pace, type LibraryMonth } from "@core";
import { prisma } from "../db/client.js";
import { clockTime, localDate } from "./attendance.js";
import { publishedClassNames } from "./classCatalog.js";
import { recordAudit } from "./audit.js";
import { notifyLater } from "./notifyMany.js";
import { badCodeCounter } from "./badCodes.js";
import { passAge, readPass } from "./studentPass.js";
import { getPhoto, withPhotos, type Photo } from "./studentPhotos.js";
import { NotFoundError, ServiceError, ValidationError } from "./errors.js";

/**
 * Library hours (2026-11-25, owner's rules). The office or the librarian gives a
 * student hours for a month; hours not done carry into the next month. At the
 * desk the first scan of a card starts a visit, a second within 5 minutes is
 * ignored, a later one ends it and the minutes count. A visit in progress can be
 * cancelled (only that visit is wiped). The visits are the real record and are
 * never edited: the librarian can set a day's total instead, with a reason, and
 * every earlier total stays. A visit still open when its day ends counts nothing.
 */

/** A second scan this soon after the first (or after scanning out) is taken as the same beep. */
export const SCAN_GAP_MINUTES = 5;
/** Hours are given in half-hour steps, at most 40 hours at once. */
export const GRANT_STEP = 30;
export const GRANT_MAX = 2400;
/** The most a day can be set to: 12 hours. */
export const DAY_MAX = 720;

const badCodes = badCodeCounter(10, 10 * 60 * 1000);
export function resetLibraryLimits() {
  badCodes.reset();
}

export { durationText };

export type DeskStudent = { id: string; name: string; rollNo: string; className: string; hasPhoto: boolean };
export type VisitOut = { id: string; state: string; inAt: string; outAt: string | null; minutes: number | null };
export type ScanOut = { action: "in" | "wait" | "out"; student: DeskStudent; visit: VisitOut; waitUntil: string | null };

const visitOut = (v: LibraryVisit): VisitOut => ({
  id: v.id, state: v.state, inAt: v.inAt.toISOString(), outAt: v.outAt?.toISOString() ?? null, minutes: v.minutes,
});

const studentSelect = {
  id: true, name: true, rollNo: true, status: true, sectionId: true, codeIssue: true,
  section: { select: { yearNumber: true, label: true, stream: { select: { code: true } } } },
} satisfies Prisma.StudentSelect;
type StudentRow = Prisma.StudentGetPayload<{ select: typeof studentSelect }>;

async function deskStudents(rows: StudentRow[]): Promise<Map<string, DeskStudent>> {
  const names = await publishedClassNames();
  const photos = await withPhotos(rows.map((r) => r.id));
  return new Map(rows.map((s) => [s.id, {
    id: s.id, name: s.name, rollNo: s.rollNo, hasPhoto: photos.has(s.id),
    className: names.get(s.sectionId)?.className ?? `${s.section.stream.code} ${s.section.yearNumber} ${s.section.label}`,
  }]));
}

function assertCurrent(s: { status: StudentStatus }) {
  if (s.status !== StudentStatus.ACTIVE) throw new ServiceError("This student is no longer studying here", 422, "student_not_current");
}

/**
 * The student a scanned card belongs to, or a refusal. A replaced or forged card
 * goes to the audit log (it may be a friend's copy); many wrong cards in a row
 * from one person slow them down.
 */
export async function studentByCard(userId: string, raw: string, action: "library.bad_code" | "students.bad_code", now = new Date()): Promise<StudentRow> {
  if (badCodes.tooMany(userId, now.getTime())) {
    throw new ServiceError("Too many wrong cards in a row. Wait a few minutes and try again.", 429, "too_many_wrong_codes");
  }
  const refuse = (code: string, message: string) => {
    badCodes.note(userId, now.getTime());
    return new ServiceError(message, 422, code);
  };
  const read = readPass(String(raw ?? ""));
  if (read.kind === "none") throw refuse("not_a_card", "That is not a student's card");
  const s = await prisma.student.findUnique({ where: { rollNo: read.rollNo }, select: studentSelect });
  if (!s) throw refuse("card_not_ours", "This card was not made by the college");
  const result = read.kind === "unsigned" ? "unsigned" : passAge(read, s.codeIssue);
  if (result === "good") return s;
  await recordAudit({ action, actorUserId: userId, targetType: "student", targetId: s.id, detail: { rollNo: s.rollNo, result } });
  if (result === "old") throw refuse("card_replaced", "This card was replaced by a newer one. Ask the student for their new card.");
  throw refuse("card_not_ours", "This card was not made by the college");
}

/** A scanned card, to open that student's page: only the id. */
export async function byCode(userId: string, raw: string, now = new Date()): Promise<{ studentId: string }> {
  const s = await studentByCard(userId, raw, "students.bad_code", now);
  return { studentId: s.id };
}

/** Visits still open from an earlier day are closed: not scanned out, nothing counted. */
async function closeStale(today: string) {
  await prisma.libraryVisit.updateMany({ where: { state: "IN", day: { lt: today } }, data: { state: "NOT_SCANNED_OUT" } });
}

const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
const gapEnd = (from: Date) => new Date(from.getTime() + SCAN_GAP_MINUTES * 60_000);

/** One beep at the library desk. */
export async function scan(userId: string, raw: string, now = new Date()): Promise<ScanOut> {
  const s = await studentByCard(userId, raw, "library.bad_code", now);
  assertCurrent(s);
  const today = localDate(now);
  await closeStale(today);
  const student = (await deskStudents([s])).get(s.id)!;
  const wait = (v: LibraryVisit, from: Date): ScanOut => ({ action: "wait", student, visit: visitOut(v), waitUntil: gapEnd(from).toISOString() });

  const open = await prisma.libraryVisit.findFirst({ where: { studentId: s.id, state: "IN" } });
  if (!open) {
    const last = await prisma.libraryVisit.findFirst({ where: { studentId: s.id, day: today, state: "OUT" }, orderBy: { outAt: "desc" } });
    if (last?.outAt && now < gapEnd(last.outAt)) return wait(last, last.outAt);
    try {
      const v = await prisma.libraryVisit.create({ data: { studentId: s.id, day: today, inAt: now, inByUserId: userId } });
      return { action: "in", student, visit: visitOut(v), waitUntil: null };
    } catch (e) {
      if (!isUnique(e)) throw e;
      const other = await prisma.libraryVisit.findFirstOrThrow({ where: { studentId: s.id, state: "IN" } });
      return wait(other, other.inAt);
    }
  }
  if (now < gapEnd(open.inAt)) return wait(open, open.inAt);

  const minutes = Math.max(0, Math.floor((now.getTime() - open.inAt.getTime()) / 60_000));
  const ended = await prisma.libraryVisit.updateMany({
    where: { id: open.id, state: "IN" },
    data: { state: "OUT", outAt: now, minutes, outByUserId: userId },
  });
  const v = await prisma.libraryVisit.findUniqueOrThrow({ where: { id: open.id } });
  if (ended.count === 0) return wait(v, v.outAt ?? v.inAt);
  await tellCounted(s.id, minutes, today);
  return { action: "out", student, visit: visitOut(v), waitUntil: null };
}

/** The student's sign-ins, for telling them. */
const signInsOf = (studentId: string) => async () =>
  (await prisma.studentAccount.findMany({ where: { studentId }, select: { userId: true } })).map((a) => a.userId);

/** "50 m counted today", and "hours for December done" when this visit finished the month. */
async function tellCounted(studentId: string, minutes: number, today: string) {
  const month = monthOf(today);
  const after = (await monthsOf(studentId, month)).find((m) => m.month === month);
  const lines: { kind: "library.counted" | "library.done"; title: string }[] = [
    { kind: "library.counted", title: `Library: ${durationText(minutes)} counted today` },
  ];
  if (after && after.owed > 0 && after.left === 0 && after.done - minutes < after.owed) {
    lines.push({ kind: "library.done", title: `Library hours for ${monthName(month)} done` });
  }
  notifyLater(signInsOf(studentId), lines.map((l) => ({ ...l, link: "library" })));
}

/** Students in the library now, longest first. */
export async function inside(now = new Date()) {
  await closeStale(localDate(now));
  const visits = await prisma.libraryVisit.findMany({
    where: { state: "IN" },
    orderBy: { inAt: "asc" },
    include: { student: { select: studentSelect } },
  });
  const people = await deskStudents(visits.map((v) => v.student));
  return visits.map((v) => ({ id: v.id, student: people.get(v.studentId)!, inAt: v.inAt.toISOString() }));
}

/** Wipes a visit in progress (scanned by mistake, or the student left without scanning). Only that visit. */
export async function cancelVisit(userId: string, id: string, now = new Date()) {
  const v = await prisma.libraryVisit.findUnique({ where: { id } });
  if (!v) throw new NotFoundError("Library visit", id);
  const done = await prisma.libraryVisit.updateMany({
    where: { id, state: "IN" },
    data: { state: "CANCELLED", cancelledAt: now, cancelledByUserId: userId },
  });
  if (done.count === 0) throw new ServiceError("Only a visit still in progress can be cancelled. Correct the day's total instead.", 409, "visit_finished");
  await recordAudit({ action: "library.visit_cancelled", actorUserId: userId, targetType: "student", targetId: v.studentId, detail: { day: v.day, inAt: v.inAt.toISOString() } });
  notifyLater(signInsOf(v.studentId), {
    kind: "library.cancelled",
    title: `Library: ${v.day === localDate(now) ? "today's" : `${v.day}'s`} visit from ${clockTime(v.inAt)} was not counted`,
    link: "library",
  });
  return { ok: true };
}

// ---- Hours given, month by month ----------------------------------------------------------

async function grantsOf(studentId: string) {
  return prisma.libraryGrant.findMany({ where: { studentId }, orderBy: { createdAt: "desc" } });
}

type DayRow = { day: string; total: number; visits: LibraryVisit[]; fixes: { minutes: number; reason: string; byUserId: string | null; createdAt: Date }[] };

/** Every day with a visit or a correction, newest first, from `from` on. */
async function daysOf(studentId: string, from?: string): Promise<DayRow[]> {
  const where = { studentId, ...(from ? { day: { gte: from } } : {}) };
  const [visits, fixes] = await Promise.all([
    prisma.libraryVisit.findMany({ where, orderBy: { inAt: "asc" } }),
    prisma.libraryDayFix.findMany({ where, orderBy: [{ createdAt: "desc" }, { seq: "desc" }] }),
  ]);
  const days = new Map<string, DayRow>();
  const dayOf = (day: string) => days.get(day) ?? days.set(day, { day, total: 0, visits: [], fixes: [] }).get(day)!;
  for (const v of visits) dayOf(v.day).visits.push(v);
  for (const f of fixes) dayOf(f.day).fixes.push(f);
  for (const d of days.values()) d.total = dayTotal(d.visits, d.fixes[0] ?? null);
  return [...days.values()].sort((a, b) => b.day.localeCompare(a.day));
}

/** The months from the first one with hours given up to `upTo`. */
async function monthsOf(studentId: string, upTo: string, grants?: { month: string; minutes: number }[]): Promise<LibraryMonth[]> {
  const given = grants ?? await grantsOf(studentId);
  if (!given.length) return [];
  const first = given.map((g) => g.month).sort()[0];
  const done: Record<string, number> = {};
  for (const d of await daysOf(studentId, `${first}-01`)) done[monthOf(d.day)] = (done[monthOf(d.day)] ?? 0) + d.total;
  return monthsFrom(given, done, upTo);
}

const DAYS_SHOWN = 60;

async function namesOf(ids: (string | null)[]) {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  const users = want.length ? await prisma.user.findMany({ where: { id: { in: want } }, select: { id: true, name: true } }) : [];
  const names = new Map(users.map((u) => [u.id, u.name]));
  return (id: string | null) => (id ? names.get(id) ?? "Someone" : "Someone");
}

/** One student's hours for the librarian: months, the pace for this month, hours given and the days. */
export async function studentCard(studentId: string, now = new Date()) {
  const s = await prisma.student.findUnique({ where: { id: studentId }, select: { id: true } });
  if (!s) throw new NotFoundError("Student", studentId);
  const today = localDate(now);
  await closeStale(today);
  const grants = await grantsOf(studentId);
  const months = await monthsOf(studentId, monthOf(today), grants);
  const thisMonth = months.find((m) => m.month === monthOf(today));
  const days = (await daysOf(studentId)).slice(0, DAYS_SHOWN);
  const by = await namesOf([...grants.map((g) => g.byUserId), ...days.flatMap((d) => d.fixes.map((f) => f.byUserId))]);
  const fixOut = (f: DayRow["fixes"][number]) => ({ minutes: f.minutes, reason: f.reason, by: by(f.byUserId), at: f.createdAt.toISOString() });
  return {
    months,
    pace: pace(thisMonth?.left ?? 0, today),
    grants: grants.map((g) => ({ id: g.id, month: g.month, minutes: g.minutes, reason: g.reason, by: by(g.byUserId), at: g.createdAt.toISOString() })),
    days: days.map((d) => ({
      day: d.day,
      total: d.total,
      fixed: d.fixes[0] ? fixOut(d.fixes[0]) : null,
      fixes: d.fixes.map(fixOut),
      visits: d.visits.map(visitOut),
    })),
  };
}

/**
 * Hours for this month or next, in half-hour steps. Taking some back needs a
 * reason and can never leave the month owing less than nothing.
 */
export async function giveHours(userId: string, studentId: string, input: { month: string; minutes: number; reason?: string | null }, now = new Date()) {
  const s = await prisma.student.findUnique({ where: { id: studentId }, select: { status: true } });
  if (!s) throw new NotFoundError("Student", studentId);
  assertCurrent(s);
  const thisMonth = monthOf(localDate(now));
  const { month, minutes } = input;
  const reason = input.reason?.trim() || null;
  if (month !== thisMonth && month !== nextMonthOf(thisMonth)) throw new ValidationError("Hours can be given for this month or next month only");
  if (!Number.isInteger(minutes) || minutes === 0 || Math.abs(minutes) % GRANT_STEP !== 0 || Math.abs(minutes) > GRANT_MAX) {
    throw new ValidationError(`Give hours in half-hour steps, up to ${GRANT_MAX / 60} hours at once`);
  }
  if (minutes < 0) {
    if (!reason || reason.length < 3) throw new ValidationError("Say why the hours are taken back");
    const grants = await grantsOf(studentId);
    const m = (await monthsOf(studentId, month, [...grants, { month, minutes }])).find((x) => x.month === month);
    if (!m || m.carried + m.given < 0) throw new ValidationError("That takes back more hours than the student owes this month");
  }
  if (reason && reason.length > 200) throw new ValidationError("Keep the reason under 200 letters");
  await prisma.libraryGrant.create({ data: { studentId, month, minutes, reason, byUserId: userId, createdAt: now } });
  await recordAudit({ action: "library.hours_given", actorUserId: userId, targetType: "student", targetId: studentId, detail: { month, minutes } });
  notifyLater(signInsOf(studentId), {
    kind: "library.given",
    title: minutes > 0
      ? `Library: ${durationText(minutes)} added for ${monthName(month)}`
      : `Library: ${durationText(minutes)} taken off ${monthName(month)}`,
    link: "library",
  });
  return studentCard(studentId, now);
}

const realDay = (day: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const [y, m, d] = day.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};

/**
 * The librarian sets one day's total (today or before), with a reason. The visits
 * stay as they were; the new total is added and every earlier one is kept.
 */
export async function fixDay(userId: string, studentId: string, day: string, input: { minutes: number; reason: string }, now = new Date()) {
  if (!realDay(day)) throw new ValidationError("Not a real date");
  if (day > localDate(now)) throw new ValidationError("A day still to come cannot be set");
  const { minutes } = input;
  const reason = String(input.reason ?? "").trim();
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > DAY_MAX) throw new ValidationError(`A day's total is between 0 and ${DAY_MAX / 60} hours`);
  if (reason.length < 3 || reason.length > 200) throw new ValidationError("Say why the day is changed (3 to 200 letters)");
  const s = await prisma.student.findUnique({ where: { id: studentId }, select: { id: true } });
  if (!s) throw new NotFoundError("Student", studentId);
  await prisma.libraryDayFix.create({ data: { studentId, day, minutes, reason, byUserId: userId, createdAt: now } });
  await recordAudit({ action: "library.day_fixed", actorUserId: userId, targetType: "student", targetId: studentId, detail: { day, minutes } });
  return studentCard(studentId, now);
}

/** A student's photo for the desk: only of a student who came to the library today. */
export async function photoForDesk(studentId: string, now = new Date()): Promise<Photo> {
  const came = await prisma.libraryVisit.findFirst({ where: { studentId, day: localDate(now) }, select: { id: true } });
  if (!came) throw new NotFoundError("Library visit today of student", studentId);
  try {
    return await getPhoto(studentId);
  } catch (e) {
    if (e instanceof NotFoundError) throw new ServiceError("No photo of this student yet", 404, "no_photo");
    throw e;
  }
}

// ---- The student's own view ------------------------------------------------------------

/** This month, the pace and the last 10 days: no names of who gave or changed anything. */
export async function mine(studentId: string, now = new Date()) {
  const today = localDate(now);
  await closeStale(today);
  const month = (await monthsOf(studentId, monthOf(today))).find((m) => m.month === monthOf(today)) ?? null;
  const days = (await daysOf(studentId)).slice(0, 10).map((d) => ({ day: d.day, total: d.total }));
  return { month, pace: pace(month?.left ?? 0, today), days };
}
