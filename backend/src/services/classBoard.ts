import type { Timetable } from "@core";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db/client.js";
import { type FileOut, type FileRef, linkFiles, openStored, releaseFiles, toFileOut } from "./uploads.js";
import { recordAudit } from "./audit.js";
import { notifyLater, shortDay, studentUsers } from "./notifyMany.js";
import { checkDate, clockTime, localDate, publishedTimetable } from "./attendance.js";
import { publishedClassNames } from "./classCatalog.js";
import { addDays, classWeeks, dayOf, periodsOn } from "./classDay.js";
import { ForbiddenError, NotFoundError, ValidationError } from "./errors.js";
import { teacherOfUser } from "./leave.js";
import {
  changedText, checkPostLimit, cleanNoticeText, createNotice, deleteNotice, findNotice, targetNames, toNoticeOut, updateNotice,
  type NoticeOut,
} from "./noticeBoard.js";

/**
 * A teacher's class board: homework and class notices for the classes they
 * teach in the published timetable. Homework is only for a subject they teach
 * that class. A teacher sees and changes only what they posted themselves;
 * anything else is "not found", so nobody learns what another teacher posted.
 *
 * Homework may carry up to ten files (sent first to /api/uploads), each with a
 * caption. A file taken off, or on deleted homework, is kept 30 days, then the
 * sweep lets it go. History lines hold file names, never captions.
 */

const MAX_TITLE = 140;
const MAX_DETAILS = 2000;
/** Past homework stays visible (as one line) this many days; homework can be set this far ahead. */
export const PAST_DAYS = 30;
export const AHEAD_DAYS = 120;
/** How far ahead to look for a subject's next class (the due-date buttons). */
const NEXT_DAYS = 14;

// ---- Who teaches what ---------------------------------------------------------------

export type BoardSubject = { id: string; name: string; kind: "theory" | "lab" | "fixed"; next: string[] };
export type BoardClass = { id: string; name: string; stream: string; year: number; subjects: BoardSubject[] };

type Teaching = { teacher: { id: string; name: string }; tt: Timetable; classes: BoardClass[] };

async function teaching(userId: string, now: Date): Promise<Teaching> {
  const tt = await publishedTimetable();
  const me = await teacherOfUser(userId, tt);
  if (!tt || !me) throw new ForbiddenError("Only a teacher with classes in the published timetable can post for a class");
  const today = localDate(now);
  const classes: BoardClass[] = [];
  for (const [classId, week] of classWeeks(tt)) {
    const subjects = new Map<string, BoardSubject>();
    for (const day of week.values()) {
      for (const p of day) {
        if (p.teacherId !== me.id) continue;
        if (!subjects.has(p.subjectId)) subjects.set(p.subjectId, { id: p.subjectId, name: p.subjectName, kind: p.kind, next: [] });
      }
    }
    if (!subjects.size) continue;
    // The next days this teacher has each subject with the class (today too while that class is still ahead): one tap sets the due date.
    for (let i = 0; i <= NEXT_DAYS; i++) {
      const date = addDays(today, i);
      for (const p of periodsOn(tt, classId, dayOf(date))) {
        if (i === 0 && !isOpen(date, p.end, now)) continue;
        const s = p.teacherId === me.id ? subjects.get(p.subjectId) : undefined;
        if (s && s.next.length < 3 && s.next.at(-1) !== date) s.next.push(date);
      }
    }
    const sec = tt.config.sections.find((x) => x.id === classId);
    const stream = tt.config.streams.find((x) => x.id === sec?.program || x.name === sec?.program)?.name ?? sec?.program ?? "";
    classes.push({
      id: classId, name: sec?.name ?? classId, stream, year: sec?.year ?? 0,
      subjects: [...subjects.values()].sort((a, b) => a.name.localeCompare(b.name)),
    });
  }
  classes.sort((a, b) => a.stream.localeCompare(b.stream) || a.year - b.year || a.name.localeCompare(b.name));
  return { teacher: { id: me.id, name: me.name }, tt, classes };
}

/** Posting needs at least one class this week; reading the list may show none. */
async function postingAs(userId: string, now: Date): Promise<Teaching> {
  const t = await teaching(userId, now);
  if (!t.classes.length) throw new ForbiddenError("You have no classes in the published timetable to post for");
  return t;
}

/**
 * The teacher's classes, each with its class-list id (`sectionId`): a notice
 * names its classes by that id, so the teacher's screen can tick them again.
 */
export async function myClasses(userId: string, now = new Date()): Promise<{ today: string; classes: (BoardClass & { sectionId: string | null })[] }> {
  const [t, names] = await Promise.all([teaching(userId, now), publishedClassNames()]);
  const sectionOfClass = new Map([...names].map(([sectionId, c]) => [c.classId, sectionId]));
  return { today: localDate(now), classes: t.classes.map((c) => ({ ...c, sectionId: sectionOfClass.get(c.id) ?? null })) };
}

/** The catalogue section of a timetable class id (what homework and notices are kept against). */
async function sectionOf(classId: string): Promise<string> {
  for (const [sectionId, c] of await publishedClassNames()) if (c.classId === classId) return sectionId;
  throw new ValidationError("This class is not on the class list yet. Ask the office to bring the class list up to date.");
}

// ---- When homework is due ---------------------------------------------------------------

/**
 * The moment homework stops being "coming up": the end of that subject's last
 * period with the class on the due date, else the end of the class's last
 * period that day, else the end of the day. "HH:MM".
 */
export function dueTime(tt: Timetable | null, classId: string | null, subjectId: string, dueDate: string): string {
  if (!tt || !classId) return "23:59";
  const periods = periodsOn(tt, classId, dayOf(dueDate));
  const own = periods.filter((p) => p.subjectId === subjectId);
  return own.at(-1)?.end ?? periods.at(-1)?.end ?? "23:59";
}

/** Still to do at `now`? Compared as "YYYY-MM-DD HH:MM" text, which sorts like time. */
export const isOpen = (dueDate: string, dueAt: string, now: Date) => `${dueDate} ${dueAt}` > `${localDate(now)} ${clockTime(now)}`;

// ---- Homework ------------------------------------------------------------------------------------

export type HomeworkOut = {
  id: string;
  classId: string | null;
  className: string;
  subjectId: string;
  subjectName: string;
  title: string;
  details: string;
  dueDate: string;
  dueAt: string;
  open: boolean;
  teacherName: string;
  files: FileOut[];
  createdAt: string;
  updatedAt: string;
};

/** What every homework read includes, so the files always come along. */
export const homeworkFiles = { files: { include: { file: true }, orderBy: { position: "asc" } } } as const;
type HomeworkRow = Prisma.HomeworkGetPayload<{ include: typeof homeworkFiles }>;

const fileNames = (h: HomeworkRow) => ({ fileNames: h.files.map((f) => f.file.fileName), fileCount: h.files.length });

export async function toHomeworkOut(rows: HomeworkRow[], now: Date): Promise<HomeworkOut[]> {
  const [tt, names] = await Promise.all([publishedTimetable(), publishedClassNames()]);
  return rows.map((h) => {
    const c = names.get(h.sectionId);
    const dueAt = dueTime(tt, c?.classId ?? null, h.subjectId, h.dueDate);
    return {
      id: h.id, classId: c?.classId ?? null, className: c?.className ?? "A class no longer on the timetable",
      subjectId: h.subjectId, subjectName: h.subjectName, title: h.title, details: h.details,
      dueDate: h.dueDate, dueAt, open: isOpen(h.dueDate, dueAt, now), teacherName: h.teacherName,
      files: h.files.map((f) => toFileOut(f.file, f.caption)),
      createdAt: h.createdAt.toISOString(), updatedAt: h.updatedAt.toISOString(),
    };
  });
}

function cleanHomework(input: { title?: string; details?: string; dueDate?: string }, today: string) {
  const title = (input.title ?? "").trim();
  const details = (input.details ?? "").trim();
  const dueDate = input.dueDate ?? "";
  if (!title) throw new ValidationError("Say what the homework is");
  if (title.length > MAX_TITLE) throw new ValidationError(`The homework line is too long (${MAX_TITLE} letters at most)`);
  if (details.length > MAX_DETAILS) throw new ValidationError(`The details are too long (${MAX_DETAILS} letters at most)`);
  checkDate(dueDate);
  if (dueDate < today) throw new ValidationError("The due date cannot be in the past");
  if (dueDate > addDays(today, AHEAD_DAYS)) throw new ValidationError(`Homework can be set at most ${AHEAD_DAYS} days ahead`);
  return { title, details, dueDate };
}

function subjectIn(t: Teaching, classId: string, subjectId: string) {
  const cls = t.classes.find((c) => c.id === classId);
  if (!cls) throw new ValidationError("You can only set homework for a class you teach");
  const subject = cls.subjects.find((s) => s.id === subjectId);
  if (!subject) throw new ValidationError("You can only set homework for a subject you teach this class");
  return { cls, subject };
}

export type NewHomework = { classId: string; subjectId: string; title?: string; details?: string; dueDate?: string; files?: FileRef[] };

/** Every check runs before any file is taken, so a refused homework leaves the files free for the next try. */
export async function createHomework(userId: string, input: NewHomework, now = new Date()): Promise<HomeworkOut> {
  const t = await postingAs(userId, now);
  const { cls, subject } = subjectIn(t, input.classId, input.subjectId);
  const clean = cleanHomework(input, localDate(now));
  const sectionId = await sectionOf(cls.id);
  checkPostLimit(userId);
  const id = await prisma.$transaction(async (tx) => {
    const linked = await linkFiles(tx, userId, input.files ?? [], [], now);
    const row = await tx.homework.create({
      data: {
        sectionId, subjectId: subject.id, subjectName: subject.name, ...clean, teacherUserId: userId, teacherName: t.teacher.name,
        files: { create: linked },
      },
      select: { id: true },
    });
    return row.id;
  });
  const row = await ownHomework(userId, id);
  await recordAudit({ actorUserId: userId, action: "homework.create", targetType: "Homework", targetId: id, detail: { title: row.title, className: cls.name, subjectName: subject.name, dueDate: row.dueDate, ...fileNames(row) } });
  notifyLater(() => studentUsers({ sectionIds: [sectionId] }), { kind: "homework.posted", title: `Homework in ${subject.name}`, body: `Due ${shortDay(row.dueDate)}` });
  return (await toHomeworkOut([row], now))[0];
}

/** `files`, when sent, is the whole new list in order (it may be empty). */
export type HomeworkChange = { title?: string; details?: string; dueDate?: string; files?: FileRef[] };

async function ownHomework(userId: string, id: string) {
  const row = await prisma.homework.findFirst({ where: { id, teacherUserId: userId }, include: homeworkFiles });
  if (!row) throw new NotFoundError("Homework", id);
  return row;
}

/** Two changes at once run one after the other: the first statement locks the homework's row. */
export async function updateHomework(userId: string, id: string, change: HomeworkChange, now = new Date()): Promise<HomeworkOut> {
  const row = await ownHomework(userId, id);
  const today = localDate(now);
  // A due date left as it was may already have passed; only a new one is checked against today.
  const clean = cleanHomework(
    { title: change.title ?? row.title, details: change.details ?? row.details, dueDate: change.dueDate ?? (row.dueDate < today ? today : row.dueDate) },
    today,
  );
  if (change.dueDate === undefined) clean.dueDate = row.dueDate;
  await prisma.$transaction(async (tx) => {
    await tx.homework.update({ where: { id }, data: { ...clean, updatedAt: now } });
    if (change.files === undefined) return;
    const current = await tx.homeworkFile.findMany({ where: { homeworkId: id }, select: { fileId: true } });
    const linked = await linkFiles(tx, userId, change.files, current, now);
    await tx.homeworkFile.deleteMany({ where: { homeworkId: id } });
    await tx.homeworkFile.createMany({ data: linked.map((l) => ({ ...l, homeworkId: id })) });
  });
  const saved = await ownHomework(userId, id);
  const [out] = await toHomeworkOut([saved], now);
  await recordAudit({ actorUserId: userId, action: "homework.update", targetType: "Homework", targetId: id, detail: { title: saved.title, className: out.className, subjectName: saved.subjectName, dueDate: saved.dueDate, ...fileNames(saved) } });
  return out;
}

/** Deletes it; its files are kept 30 days, then let go. */
export async function removeHomework(userId: string, id: string, now = new Date()): Promise<void> {
  const row = await ownHomework(userId, id);
  const [out] = await toHomeworkOut([row], now);
  await prisma.$transaction(async (tx) => {
    const files = await tx.homeworkFile.findMany({ where: { homeworkId: id }, select: { fileId: true } });
    await tx.homework.delete({ where: { id } });
    await releaseFiles(tx, files.map((f) => f.fileId), now);
  });
  await recordAudit({ actorUserId: userId, action: "homework.delete", targetType: "Homework", targetId: id, detail: { title: row.title, className: out.className, subjectName: row.subjectName, dueDate: row.dueDate, ...fileNames(row) } });
}

/** A file on homework: one of this teacher's own (`teacherUserId`) or one set for this class (`sectionId`); any other is "not found". */
export async function openHomeworkFile(
  where: { teacherUserId: string } | { sectionId: string },
  id: string, fileId: string, opts: { preview?: boolean; missing?: string } = {},
) {
  const hit = await prisma.homeworkFile.findFirst({ where: { homeworkId: id, fileId, homework: where }, select: { fileId: true } });
  if (!hit) throw new NotFoundError("Homework", id);
  return openStored(hit.fileId, opts);
}

/** For the teacher's own screen. */
export const myHomeworkFile = (userId: string, id: string, fileId: string, opts: { preview?: boolean } = {}) =>
  openHomeworkFile({ teacherUserId: userId }, id, fileId, opts);

/** Everything a teacher has posted that is still worth seeing: homework of the last 30 days on, and their notices. */
export async function mine(userId: string, now = new Date()): Promise<{ today: string; homework: HomeworkOut[]; notices: NoticeOut[] }> {
  const today = localDate(now);
  const [homework, notices, names] = await Promise.all([
    prisma.homework.findMany({
      where: { teacherUserId: userId, dueDate: { gte: addDays(today, -PAST_DAYS) } },
      include: homeworkFiles,
      orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
      take: 300,
    }),
    prisma.announcement.findMany({
      where: { authorUserId: userId, byTeacher: true },
      include: { audience: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 100,
    }),
    targetNames(),
  ]);
  return { today, homework: await toHomeworkOut(homework, now), notices: notices.map((n) => toNoticeOut(n, names)) };
}

// ---- Class notices -----------------------------------------------------------------------------

export type ClassNoticeInput = { title?: string; body?: string; until?: string | null; classIds?: string[] };

/** The classes' catalogue sections; each must be one this teacher teaches, or one the notice already had. */
async function classTargets(t: Teaching, classIds: string[] | undefined, already: string[] = []): Promise<string[]> {
  const ids = [...new Set(classIds ?? [])];
  if (!ids.length) throw new ValidationError("Choose at least one class");
  const mineIds = new Set(t.classes.map((c) => c.id));
  const sections = await Promise.all(ids.map(sectionOf));
  if (ids.some((id, i) => !mineIds.has(id) && !already.includes(sections[i]))) throw new ValidationError("You can only post to a class you teach");
  return sections;
}

export async function createClassNotice(userId: string, input: ClassNoticeInput, now = new Date()): Promise<NoticeOut> {
  const t = await postingAs(userId, now);
  const text = cleanNoticeText(input, localDate(now));
  const classes = await classTargets(t, input.classIds);
  return createNotice(userId, { ...text, everyone: false, byTeacher: true, streams: [], classes });
}

async function ownNotice(userId: string, id: string) {
  const row = await findNotice({ id, authorUserId: userId, byTeacher: true });
  if (!row) throw new NotFoundError("Notice", id);
  return row;
}

export async function updateClassNotice(userId: string, id: string, input: ClassNoticeInput, now = new Date()): Promise<NoticeOut> {
  const row = await ownNotice(userId, id);
  const text = changedText(row, input, localDate(now));
  const classes = input.classIds === undefined ? null : await classTargets(await teaching(userId, now), input.classIds, row.audience.map((x) => x.targetId));
  return updateNotice(userId, id, text, classes ? { everyone: false, streams: [], classes } : null);
}

export async function removeClassNotice(userId: string, id: string): Promise<void> {
  await deleteNotice(userId, await ownNotice(userId, id));
}
