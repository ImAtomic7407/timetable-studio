import { DAYS, type Day } from "@core";
import { prisma } from "../db/client.js";
import { clockTime, localDate, publishedTimetable } from "./attendance.js";
import { addDays, classWeeks, dayOf, periodsOn, type ClassPeriod } from "./classDay.js";
import { isOpen, PAST_DAYS, AHEAD_DAYS, toHomeworkOut, homeworkFiles, openHomeworkFile, type HomeworkOut } from "./classBoard.js";
import { ForbiddenError } from "./errors.js";
import { openSharedFile } from "./materials.js";
import { toFileOut, type FileOut } from "./uploads.js";
import { noticesFor, type NoticeOut } from "./noticeBoard.js";
import { spans, type Mark, type Span } from "./attendanceSpans.js";
import { whoAmI, type Me } from "./studentWho.js";
import { unansweredCount } from "./fieldRequests.js";
import { getPhoto, withPhotos, type Photo } from "./studentPhotos.js";
import { passesOf } from "./studentPass.js";
import { cached } from "../cache/index.js";
import { cardFields, type CardField } from "./cardFields.js";

/**
 * The student's own area. Everything is worked out from the signed-in account:
 * its StudentAccount → the student → their current class. Nothing here takes a
 * student id, so no request can reach another student's record.
 */

/** Attendance is counted over this many days back; the material list keeps the newest this many. */
const ATTENDANCE_DAYS = 400;
const MATERIAL_SHOWN = 100;

// ---- Replies ------------------------------------------------------------------------------

export type PortalPeriod = Omit<ClassPeriod, "subjectId" | "teacherId">;

export type TodayClass = PortalPeriod & {
  /** Who takes the class instead today, if someone stands in. */
  cover: string | null;
  /** The student's own mark: "present", "absent" (the class is over and they were not marked), "open" (the register is being taken), or null (not taken). */
  mark: "present" | "absent" | "open" | null;
  markedAt: string | null;
};

export type SubjectCount = { subject: string; present: number; total: number };

export type MaterialItem = {
  id: string;
  title: string;
  note: string;
  teacherName: string;
  updatedAt: string;
  files: FileOut[];
};

export type StudentHome = {
  today: string;
  now: string;
  me: { name: string; rollNo: string; className: string; stream: string; year: number; letter: string; phone: string | null; email: string | null; fatherName: string | null; hasPhoto: boolean; fields: CardField[] };
  /** Open office requests this student has not answered yet. */
  requests: number;
  grid: { periods: { n: number; start: string; end: string }[]; lunchAfter: number };
  todayClasses: TodayClass[];
  week: { day: Day; periods: PortalPeriod[] }[];
  attendance: { present: number; total: number; bySubject: SubjectCount[]; weeks: Span[]; months: Span[] };
  homework: { open: HomeworkOut[]; past: HomeworkOut[] };
  notices: NoticeOut[];
  material: { subject: string; items: MaterialItem[] }[];
};

const shown = ({ subjectId: _s, teacherId: _t, ...p }: ClassPeriod): PortalPeriod => p;

/**
 * The whole first page in one reply. `showPrivate` is false while a staff member
 * views as the student without the contact-details permission: the student's own
 * contact details and private card fields are then left out.
 */
export async function home(userId: string, now = new Date(), { showPrivate = true }: { showPrivate?: boolean } = {}): Promise<StudentHome> {
  const me = await whoAmI(userId);
  const today = localDate(now);
  const tt = await publishedTimetable();
  const todays = tt && me.classId ? periodsOn(tt, me.classId, dayOf(today)) : [];

  const [covers, sheets, attendance, homework, notices, material, own, photos, requests] = await Promise.all([
    me.classId
      ? cached(`portal:covers:${me.classId}:${today}`, () => prisma.coverAssignment.findMany({ where: { date: today, sectionId: me.classId!, releasedAt: null }, select: { period: true, coverName: true } }))
      : [],
    // Only rows are cached: whether a register is still open is worked out below, at this minute.
    cached(`portal:sheets:${me.sectionId}:${me.id}:${today}`, () => prisma.classAttendance.findMany({
      where: { date: today, sectionId: me.sectionId },
      select: { period: true, endsAt: true, students: { where: { studentId: me.id }, select: { present: true, markedAt: true } } },
    })),
    countAttendance(me.id, now),
    homeworkFor(me, now),
    cached(`portal:notices:${me.id}:${me.sectionId}:${me.streamId}:${today}`, () => noticesFor(me, today)),
    materialFor(me, tt),
    cached(`portal:own:${me.id}`, () => prisma.student.findUnique({ where: { id: me.id }, select: { phone: true, email: true, fatherName: true } })),
    cached(`portal:photo:${me.id}`, async () => (await withPhotos([me.id])).has(me.id)),
    unansweredCount(me, now),
  ]);
  const fields = await cardFields(me.id, showPrivate);

  const coverAt = new Map(covers.map((c) => [c.period, c.coverName]));
  const sheetAt = new Map(sheets.map((s) => [s.period, s]));
  const todayClasses: TodayClass[] = todays.map((p) => {
    const sheet = sheetAt.get(p.period);
    const row = sheet?.students[0];
    const mark = !sheet || !row ? null : row.present ? "present" : isOpen(today, sheet.endsAt, now) ? "open" : "absent";
    return { ...shown(p), cover: coverAt.get(p.period) ?? null, mark, markedAt: row?.present && row.markedAt ? clockTime(row.markedAt) : null };
  });

  const weekOf = tt && me.classId ? classWeeks(tt).get(me.classId) : undefined;
  return {
    today,
    now: clockTime(now),
    me: { name: me.name, rollNo: me.rollNo, className: me.className, stream: me.streamName, year: me.year, letter: me.letter,
      phone: showPrivate ? (own?.phone ?? null) : null, email: showPrivate ? (own?.email ?? null) : null,
      fatherName: showPrivate ? (own?.fatherName ?? null) : null, hasPhoto: photos, fields },
    requests,
    grid: { periods: (tt?.config.grid.periods ?? []).map((p) => ({ n: p.n, start: p.start, end: p.end })), lunchAfter: tt?.config.grid.lunchAfter ?? 0 },
    todayClasses,
    week: DAYS.map((day) => ({ day, periods: (weekOf?.get(day) ?? []).map(shown) })),
    attendance,
    homework,
    notices,
    material,
  };
}

/** Present out of taken, overall, by subject, week by week and month by month. A register still being taken counts only once the student is marked. */
async function countAttendance(studentId: string, now: Date) {
  const today = localDate(now);
  // The marks are cached; a register still open at this minute is left out below.
  const rows = await cached(`portal:marks:${studentId}:${today}`, () => prisma.studentAttendance.findMany({
    where: { studentId, sheet: { date: { gte: addDays(today, -ATTENDANCE_DAYS), lte: today } } },
    select: { present: true, sheet: { select: { subjectName: true, date: true, endsAt: true } } },
  }));
  const by = new Map<string, SubjectCount>();
  const marks: Mark[] = [];
  let present = 0;
  let total = 0;
  for (const r of rows) {
    if (!r.present && r.sheet.date === today && isOpen(today, r.sheet.endsAt, now)) continue;
    marks.push({ date: r.sheet.date, present: r.present });
    total++;
    if (r.present) present++;
    const s = by.get(r.sheet.subjectName) ?? by.set(r.sheet.subjectName, { subject: r.sheet.subjectName, present: 0, total: 0 }).get(r.sheet.subjectName)!;
    s.total++;
    if (r.present) s.present++;
  }
  return {
    present, total, bySubject: [...by.values()].sort((a, b) => a.subject.localeCompare(b.subject)),
    weeks: spans(marks, "week"), months: spans(marks, "month"),
  };
}

/** Coming up (soonest first) and the last 30 days' past homework (newest first). */
async function homeworkFor(me: Me, now: Date): Promise<{ open: HomeworkOut[]; past: HomeworkOut[] }> {
  const today = localDate(now);
  // Shared by the whole class; open or past is worked out by toHomeworkOut at this minute.
  const rows = await cached(`portal:homework:${me.sectionId}:${today}`, () => prisma.homework.findMany({
    where: { sectionId: me.sectionId, dueDate: { gte: addDays(today, -PAST_DAYS), lte: addDays(today, AHEAD_DAYS) } },
    include: homeworkFiles,
    orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
    take: 400,
  }));
  const all = await toHomeworkOut(rows, now);
  const open = all.filter((h) => h.open).sort((a, b) => `${a.dueDate} ${a.dueAt}`.localeCompare(`${b.dueDate} ${b.dueAt}`));
  const past = all.filter((h) => !h.open).reverse();
  return { open, past };
}

/** The class's material, filed under the subject its teacher teaches the class (a lab under its theory subject when both). */
async function materialFor(me: Me, tt: Awaited<ReturnType<typeof publishedTimetable>>) {
  if (!me.classId) return [];
  const classId = me.classId;
  // Shared by the whole class.
  const rows = await cached(`portal:material:${classId}`, () => prisma.material.findMany({
    where: { audience: { some: { sectionId: classId } } },
    select: {
      id: true, title: true, note: true, updatedAt: true, ownerUserId: true,
      files: { select: { caption: true, file: true }, orderBy: { position: "asc" } },
      owner: { select: { name: true, teacherAccount: { select: { teacher: { select: { keys: { select: { key: true } } } } } } } },
    },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: MATERIAL_SHOWN,
  }));
  // What each timetable teacher teaches this class, theory before lab.
  const subjectsOf = new Map<string, ClassPeriod[]>();
  for (const day of (tt && classWeeks(tt).get(me.classId)?.values()) ?? []) {
    for (const p of day) if (p.teacherId) (subjectsOf.get(p.teacherId) ?? subjectsOf.set(p.teacherId, []).get(p.teacherId)!).push(p);
  }
  const subjectFor = (keys: string[]) => {
    const taught = keys.flatMap((k) => subjectsOf.get(k) ?? []);
    const pick = taught.find((p) => p.kind === "theory") ?? taught[0];
    return pick?.subjectName ?? "Other";
  };
  const groups = new Map<string, MaterialItem[]>();
  for (const m of rows) {
    const subject = subjectFor(m.owner.teacherAccount?.teacher.keys.map((k) => k.key) ?? []);
    const list = groups.get(subject) ?? groups.set(subject, []).get(subject)!;
    list.push({
      id: m.id, title: m.title, note: m.note, teacherName: m.owner.name, updatedAt: m.updatedAt.toISOString(),
      files: m.files.map((f) => toFileOut(f.file, f.caption)),
    });
  }
  return [...groups].map(([subject, items]) => ({ subject, items }))
    .sort((a, b) => (a.subject === "Other" ? 1 : b.subject === "Other" ? -1 : a.subject.localeCompare(b.subject)));
}

// ---- Every class register, newest first ---------------------------------------------------------

export type AttendanceRow = {
  date: string;
  period: number;
  startsAt: string;
  endsAt: string;
  subjectName: string;
  teacherName: string;
  present: boolean;
  /** Not marked yet while the register is still being taken (as Home's "open"), so it is not shown as Absent. */
  open: boolean;
  markedAt: string | null;
  cursor: string;
};

export async function attendance(userId: string, query: { before?: string; limit?: number; subject?: string } = {}, now = new Date()): Promise<{ rows: AttendanceRow[] }> {
  const me = await whoAmI(userId);
  const today = localDate(now);
  const limit = Math.min(Math.max(query.limit ?? 60, 1), 200);
  const [d, p] = query.before?.split("|") ?? [];
  const beforeOk = d && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isInteger(Number(p));
  const load = () => prisma.studentAttendance.findMany({
    where: {
      studentId: me.id,
      sheet: {
        date: { gte: addDays(today, -ATTENDANCE_DAYS), lte: today },
        ...(query.subject ? { subjectName: query.subject } : {}),
        ...(beforeOk ? { OR: [{ date: { lt: d } }, { date: d, period: { lt: Number(p) } }] } : {}),
      },
    },
    select: { present: true, markedAt: true, sheet: { select: { date: true, period: true, startsAt: true, endsAt: true, subjectName: true, teacherName: true } } },
    orderBy: [{ sheet: { date: "desc" } }, { sheet: { period: "desc" } }],
    take: limit,
  });
  // The first page (all subjects or one) is what is opened most; later pages and odd filters go straight to the database.
  const rows = !beforeOk && (query.subject ?? "").length <= 80
    ? await cached(`portal:registers:${me.id}:${today}:${limit}:${query.subject ?? ""}`, load)
    : await load();
  return {
    rows: rows.map((r) => ({
      ...r.sheet, present: r.present, open: !r.present && isOpen(r.sheet.date, r.sheet.endsAt, now),
      markedAt: r.present && r.markedAt ? clockTime(r.markedAt) : null,
      cursor: `${r.sheet.date}|${r.sheet.period}`,
    })),
  };
}

/** A file on study material shared with the student's own class (`fileId`, or the first); any other is "not found". */
export async function materialFile(userId: string, id: string, fileId?: string, opts: { preview?: boolean } = {}) {
  const me = await whoAmI(userId);
  if (!me.classId) throw new ForbiddenError("Your class is not on the published timetable yet");
  return openSharedFile(id, me.classId, fileId, opts);
}

/** The student's own photo. */
export async function myPhoto(userId: string): Promise<Photo> {
  const me = await whoAmI(userId);
  return getPhoto(me.id);
}

/** The student's own card code (the QR). Not given while a staff member is viewing as the student. */
export async function myCard(userId: string, viewingAs: boolean): Promise<{ code: string }> {
  if (viewingAs) throw new ForbiddenError("The card is private to the student");
  const me = await whoAmI(userId);
  const [pass] = await passesOf([me.id]);
  return { code: pass!.code };
}

/** A file on homework set for the student's own class; any other is "not found". */
export async function homeworkFile(userId: string, id: string, fileId: string, opts: { preview?: boolean } = {}) {
  const me = await whoAmI(userId);
  return openHomeworkFile({ sectionId: me.sectionId }, id, fileId, { ...opts, missing: "This file is missing. Ask your teacher to add it again" });
}
