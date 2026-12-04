import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db/client.js";
import { publishedTimetable } from "./attendance.js";
import { publishedClassNames } from "./classCatalog.js";
import { classWeeks } from "./classDay.js";
import { ForbiddenError, NotFoundError, ServiceError, ValidationError } from "./errors.js";
import { announce } from "./live.js";
import { recordAudit } from "./audit.js";
import { notifyLater } from "./notifyMany.js";
import { slidingLimit } from "./slidingLimit.js";
import { teacherOfAccount } from "./accounts.js";
import { linkKeys } from "./teacherKeys.js";
import { getPhoto, withPhotos, type Photo } from "./studentPhotos.js";
import { whoAmI, type Me } from "./studentWho.js";

/**
 * Doubts: a private chat between one student and one teacher
 * (docs/superpowers/specs/2026-11-19-student-connections-design.md §6).
 *
 * The student never learns who the teacher is beyond the name on the timetable:
 * they hold an opaque `ref`, worked out here from the two ids and checked again
 * on every message. Everything a student is sent is built field by field, so no
 * phone, email, user name or account id can slip into a reply. Nobody who is
 * "viewing as" someone reads a message or writes one. Message bodies never go
 * into the log (the routes hide them) or the audit trail.
 */

export const MAX_TEXT = 2000;
const PAUSE_DAYS = 7;
const THREADS_SHOWN = 500;
const MESSAGES_SHOWN = 300;

const HELD = "Doubts are private between a student and their teacher";

// ---- Limits ---------------------------------------------------------------------------------

const studentLimit = slidingLimit([{ ms: 10 * 60_000, max: 10 }, { ms: 24 * 3600_000, max: 60 }], "You have sent a lot of messages. Wait a little and try again.");
const teacherLimit = slidingLimit([{ ms: 3600_000, max: 120 }], "You have sent a lot of replies in the last hour. Wait a little and try again.");

/** Tests only. */
export function resetDoubtLimits() {
  studentLimit.reset();
  teacherLimit.reset();
}

// ---- Small rules --------------------------------------------------------------------------------

/** What was typed, tidied: control characters out (new lines stay), 1 to 2000 letters. */
export function cleanText(raw: unknown): string {
  if (typeof raw !== "string") throw new ValidationError("Write your message first");
  // eslint-disable-next-line no-control-regex
  const text = raw.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u2028\u2029]/g, "").trim();
  if (!text) throw new ValidationError("Write your message first");
  if (text.length > MAX_TEXT) throw new ValidationError(`The message is too long (${MAX_TEXT} letters at most)`);
  return text;
}

/** The handle a student holds for one teacher: not the teacher's id, and different for every student. */
export function refFor(studentId: string, teacherId: string): string {
  return createHash("sha256").update(`${studentId}:${teacherId}`).digest("base64url").slice(0, 16);
}

class NotYourTeacherError extends ServiceError {
  constructor() {
    super("You can write only to the teachers of your class", 404, "not_found");
  }
}

const noViewing = () => new ForbiddenError(HELD);

type Viewing = boolean;

// ---- Who teaches a class ----------------------------------------------------------------------------

type Teaching = { teacherId: string; name: string; subjects: string[] };

/** The teachers of a class in the published timetable (a cover teacher is not one), as master-list teachers. */
async function teachersOfClass(classId: string | null): Promise<Map<string, Teaching>> {
  const out = new Map<string, Teaching>();
  const tt = await publishedTimetable();
  if (!tt || !classId) return out;
  const week = classWeeks(tt).get(classId);
  if (!week) return out;
  const periods = [...week.values()].flat().filter((p) => p.teacherId);
  const linked = await linkKeys(periods.map((p) => p.teacherId!));
  for (const p of periods) {
    const teacherId = linked.get(p.teacherId!);
    if (!teacherId) continue;
    const t = out.get(teacherId) ?? out.set(teacherId, { teacherId, name: p.teacherName, subjects: [] }).get(teacherId)!;
    if (!t.subjects.includes(p.subjectName)) t.subjects.push(p.subjectName);
  }
  for (const t of out.values()) t.subjects.sort();
  return out;
}

const live = (until: Date | null, now: Date) => Boolean(until && until > now);
const accountOf = (teacherId: string) => prisma.teacherAccount.findUnique({ where: { teacherId }, select: { userId: true } }).then((a) => a?.userId);

// ---- The student's side ------------------------------------------------------------------------------

export type DoubtTeacher = { ref: string; name: string; subjects: string[] };
export type StudentThread = { id: string; ref: string; teacherName: string; subjects: string[]; last: string; lastAt: string; unread: boolean; canWrite: boolean; paused: boolean };
export type StudentDoubts = { teachers: DoubtTeacher[]; threads: StudentThread[]; viewing?: true; counts?: { threads: number; unread: number } };

const unreadByStudent = (t: { lastFrom: string; lastAt: Date; studentReadAt: Date | null }) => t.lastFrom === "teacher" && (!t.studentReadAt || t.studentReadAt < t.lastAt);

/** Who the student can ask, and their threads, newest first. While viewing as a student: counts only. */
export async function studentList(userId: string, viewing: Viewing, now = new Date()): Promise<StudentDoubts> {
  const me = await whoAmI(userId);
  const rows = await prisma.doubtThread.findMany({
    where: { studentId: me.id }, orderBy: { lastAt: "desc" }, take: THREADS_SHOWN,
    include: { teacher: { select: { name: true } }, messages: { orderBy: { createdAt: "desc" }, take: 1, select: { body: true } } },
  });
  if (viewing) return { teachers: [], threads: [], viewing: true, counts: { threads: rows.length, unread: rows.filter(unreadByStudent).length } };
  const teaching = await teachersOfClass(me.classId);
  return {
    teachers: [...teaching.values()].map((t) => ({ ref: refFor(me.id, t.teacherId), name: t.name, subjects: t.subjects })).sort((a, b) => a.name.localeCompare(b.name)),
    threads: rows.map((t) => {
      const now_ = teaching.get(t.teacherId);
      return {
        id: t.id, ref: refFor(me.id, t.teacherId), teacherName: now_?.name ?? t.teacher.name, subjects: now_?.subjects ?? [],
        last: t.messages[0]?.body.slice(0, 140) ?? "", lastAt: t.lastAt.toISOString(), unread: unreadByStudent(t),
        canWrite: Boolean(now_), paused: live(t.pausedUntil, now),
      };
    }),
  };
}

export type StudentMessage = { id: string; mine: boolean; text: string; at: string };
export type StudentConversation = { id: string; ref: string; teacherName: string; subjects: string[]; canWrite: boolean; paused: boolean; messages: StudentMessage[] };

/** One of the student's own threads; it is marked read. Refused while viewing as the student. */
export async function studentThread(userId: string, viewing: Viewing, id: string, now = new Date()): Promise<StudentConversation> {
  if (viewing) throw noViewing();
  const me = await whoAmI(userId);
  const t = await prisma.doubtThread.findFirst({ where: { id, studentId: me.id }, include: { teacher: { select: { name: true } } } });
  if (!t) throw new NotFoundError("Conversation", id);
  const [messages, teaching] = await Promise.all([
    prisma.doubtMessage.findMany({ where: { threadId: t.id }, orderBy: { createdAt: "desc" }, take: MESSAGES_SHOWN, select: { id: true, fromStudent: true, body: true, createdAt: true } }),
    teachersOfClass(me.classId),
  ]);
  await prisma.doubtThread.update({ where: { id: t.id }, data: { studentReadAt: now } });
  const nowTeaching = teaching.get(t.teacherId);
  return {
    id: t.id, ref: refFor(me.id, t.teacherId), teacherName: nowTeaching?.name ?? t.teacher.name, subjects: nowTeaching?.subjects ?? [],
    canWrite: Boolean(nowTeaching), paused: live(t.pausedUntil, now),
    messages: messages.reverse().map((m) => ({ id: m.id, mine: m.fromStudent, text: m.body, at: m.createdAt.toISOString() })),
  };
}

/** The student writes to one of their teachers (first message or a follow-up). */
export async function studentSend(userId: string, viewing: Viewing, ref: unknown, text: unknown, now = new Date()): Promise<StudentConversation> {
  if (viewing) throw noViewing();
  const me = await whoAmI(userId);
  const body = cleanText(text);
  const teaching = await teachersOfClass(me.classId);
  const teacher = typeof ref === "string" ? [...teaching.values()].find((t) => refFor(me.id, t.teacherId) === ref) : undefined;
  if (!teacher) throw new NotYourTeacherError();
  const before = await prisma.doubtThread.findUnique({ where: { studentId_teacherId: { studentId: me.id, teacherId: teacher.teacherId } }, select: { pausedUntil: true, lastFrom: true, answeredAt: true } });
  if (live(before?.pausedUntil ?? null, now)) throw new ForbiddenError("Your teacher has paused messages for now");
  studentLimit.check(userId, now.getTime());
  const thread = await prisma.$transaction(async (tx) => {
    const data = { sectionId: me.sectionId, lastAt: now, lastFrom: "student", studentReadAt: now, answeredAt: null } satisfies Prisma.DoubtThreadUncheckedUpdateInput;
    const t = await tx.doubtThread.upsert({
      where: { studentId_teacherId: { studentId: me.id, teacherId: teacher.teacherId } },
      create: { studentId: me.id, teacherId: teacher.teacherId, ...data },
      update: data,
    });
    await tx.doubtMessage.create({ data: { threadId: t.id, fromStudent: true, authorUserId: userId, body, createdAt: now } });
    return t;
  });
  const teacherUser = await accountOf(teacher.teacherId);
  announce(["doubts"], [userId, ...(teacherUser ? [teacherUser] : [])]);
  // Once per waiting doubt: follow-ups before the teacher answers do not tell again. Never the words.
  if (teacherUser && (!before || before.lastFrom === "teacher" || before.answeredAt)) {
    const about = teacher.subjects.length === 1 ? `a doubt in ${teacher.subjects[0]}` : "you a doubt";
    notifyLater([teacherUser], { kind: "doubt.asked", title: `${me.name} asked ${about}` });
  }
  return studentThread(userId, false, thread.id, now);
}

// ---- The teacher's side ----------------------------------------------------------------------------------

async function teacherIdOf(userId: string): Promise<string> {
  const id = await teacherOfAccount(userId);
  if (!id) throw new ForbiddenError("Doubts are answered from a teacher's own sign-in");
  return id;
}

export type TeacherThread = {
  id: string; studentName: string; rollNo: string; className: string; hasPhoto: boolean;
  last: string; lastAt: string; lastFrom: "student" | "teacher"; unread: boolean; answered: boolean; paused: boolean;
};
export type TeacherDoubts = {
  /** Waiting for an answer, newest first, with the student's message shown whole. */
  new: (TeacherThread & { text: string })[];
  classes: { sectionId: string; className: string; unread: number; threads: TeacherThread[] }[];
  viewing?: true;
  counts?: { threads: number; unread: number; new: number };
};

const unreadByTeacher = (t: { lastFrom: string; lastAt: Date; teacherReadAt: Date | null }) => t.lastFrom === "student" && (!t.teacherReadAt || t.teacherReadAt < t.lastAt);

/** The teacher's threads: waiting ones first, then by class. While viewing as the teacher: counts only. */
export async function teacherList(userId: string, viewing: Viewing, now = new Date()): Promise<TeacherDoubts> {
  const teacherId = await teacherIdOf(userId);
  const rows = await prisma.doubtThread.findMany({
    where: { teacherId, student: { status: "ACTIVE" } }, orderBy: { lastAt: "desc" }, take: THREADS_SHOWN,
    include: {
      student: { select: { name: true, rollNo: true, sectionId: true, section: { select: { yearNumber: true, label: true, stream: { select: { code: true } } } } } },
      messages: { orderBy: { createdAt: "desc" }, take: 1, select: { body: true } },
    },
  });
  const waiting = (t: (typeof rows)[number]) => t.lastFrom === "student" && !t.answeredAt;
  if (viewing) return { new: [], classes: [], viewing: true, counts: { threads: rows.length, unread: rows.filter(unreadByTeacher).length, new: rows.filter(waiting).length } };
  const [photos, names] = await Promise.all([withPhotos(rows.map((r) => r.studentId)), publishedClassNames()]);
  const classOf = (t: (typeof rows)[number]) => names.get(t.student.sectionId)?.className ?? `${t.student.section.stream.code} ${t.student.section.yearNumber} ${t.student.section.label}`;
  const shown = (t: (typeof rows)[number]): TeacherThread => ({
    id: t.id, studentName: t.student.name, rollNo: t.student.rollNo, className: classOf(t), hasPhoto: photos.has(t.studentId),
    last: t.messages[0]?.body.slice(0, 140) ?? "", lastAt: t.lastAt.toISOString(), lastFrom: t.lastFrom === "teacher" ? "teacher" : "student",
    unread: unreadByTeacher(t), answered: Boolean(t.answeredAt), paused: live(t.pausedUntil, now),
  });
  const byClass = new Map<string, { sectionId: string; className: string; unread: number; threads: TeacherThread[] }>();
  for (const t of rows) {
    const g = byClass.get(t.student.sectionId) ?? byClass.set(t.student.sectionId, { sectionId: t.student.sectionId, className: classOf(t), unread: 0, threads: [] }).get(t.student.sectionId)!;
    const s = shown(t);
    g.threads.push(s);
    if (s.unread) g.unread++;
  }
  return {
    new: rows.filter(waiting).map((t) => ({ ...shown(t), text: t.messages[0]?.body ?? "" })),
    classes: [...byClass.values()].sort((a, b) => a.className.localeCompare(b.className)),
  };
}

export type TeacherMessage = { id: string; fromStudent: boolean; text: string; at: string };
export type TeacherConversation = {
  id: string; student: { name: string; rollNo: string; className: string; hasPhoto: boolean };
  answered: boolean; paused: boolean; pausedUntil: string | null; messages: TeacherMessage[];
};

async function ownThread(teacherId: string, id: string) {
  const t = await prisma.doubtThread.findFirst({
    where: { id, teacherId },
    include: { student: { select: { id: true, name: true, rollNo: true, status: true, sectionId: true, section: { select: { yearNumber: true, label: true, stream: { select: { code: true } } } }, account: { select: { userId: true } } } } },
  });
  if (!t) throw new NotFoundError("Conversation", id);
  return t;
}

/** One of this teacher's threads, marked read. Refused while viewing as the teacher. */
export async function teacherThread(userId: string, viewing: Viewing, id: string, now = new Date()): Promise<TeacherConversation> {
  if (viewing) throw noViewing();
  const t = await ownThread(await teacherIdOf(userId), id);
  const [messages, photos, names] = await Promise.all([
    prisma.doubtMessage.findMany({ where: { threadId: t.id }, orderBy: { createdAt: "desc" }, take: MESSAGES_SHOWN, select: { id: true, fromStudent: true, body: true, createdAt: true } }),
    withPhotos([t.studentId]),
    publishedClassNames(),
  ]);
  await prisma.doubtThread.update({ where: { id: t.id }, data: { teacherReadAt: now } });
  const s = t.student;
  return {
    id: t.id,
    student: { name: s.name, rollNo: s.rollNo, className: names.get(s.sectionId)?.className ?? `${s.section.stream.code} ${s.section.yearNumber} ${s.section.label}`, hasPhoto: photos.has(s.id) },
    answered: Boolean(t.answeredAt), paused: live(t.pausedUntil, now), pausedUntil: live(t.pausedUntil, now) ? t.pausedUntil!.toISOString() : null,
    messages: messages.reverse().map((m) => ({ id: m.id, fromStudent: m.fromStudent, text: m.body, at: m.createdAt.toISOString() })),
  };
}

/** The photo of the student of one of this teacher's threads. */
export async function teacherPhoto(userId: string, id: string): Promise<Photo> {
  const t = await ownThread(await teacherIdOf(userId), id);
  return getPhoto(t.studentId);
}

/** The teacher answers a student who wrote to them. */
export async function teacherReply(userId: string, viewing: Viewing, id: string, text: unknown, now = new Date()): Promise<TeacherConversation> {
  if (viewing) throw noViewing();
  const t = await ownThread(await teacherIdOf(userId), id);
  const body = cleanText(text);
  if (t.student.status !== "ACTIVE") throw new ForbiddenError("This student has left, so you cannot write to them");
  teacherLimit.check(userId, now.getTime());
  await prisma.$transaction([
    prisma.doubtMessage.create({ data: { threadId: t.id, fromStudent: false, authorUserId: userId, body, createdAt: now } }),
    prisma.doubtThread.update({ where: { id: t.id }, data: { lastAt: now, lastFrom: "teacher", teacherReadAt: now } }),
  ]);
  announce(["doubts"], [userId, ...(t.student.account ? [t.student.account.userId] : [])]);
  // The first answer to what the student asked tells them; more lines before they write again do not.
  if (t.student.account && t.lastFrom === "student") {
    notifyLater([t.student.account.userId], async () => {
      const teacher = await prisma.teacher.findUnique({ where: { id: t.teacherId }, select: { name: true } });
      return { kind: "doubt.answered", title: `${teacher?.name ?? "Your teacher"} answered your doubt` };
    });
  }
  return teacherThread(userId, false, id, now);
}

/** Take it out of "waiting": a new message from the student brings it back. */
export async function teacherAnswered(userId: string, viewing: Viewing, id: string, now = new Date()): Promise<{ answered: true }> {
  if (viewing) throw noViewing();
  const t = await ownThread(await teacherIdOf(userId), id);
  await prisma.doubtThread.update({ where: { id: t.id }, data: { answeredAt: now, teacherReadAt: now } });
  announce(["doubts"], [userId]);
  return { answered: true };
}

/** Stop this student writing for 7 days (`days` 7), or let them write again (`days` 0). */
export async function teacherPause(userId: string, viewing: Viewing, id: string, days: unknown, now = new Date()): Promise<{ paused: boolean; pausedUntil: string | null }> {
  if (viewing) throw noViewing();
  if (days !== 0 && days !== PAUSE_DAYS) throw new ValidationError("Choose 7 days, or 0 to let them write again");
  const t = await ownThread(await teacherIdOf(userId), id);
  const until = days === 0 ? null : new Date(now.getTime() + PAUSE_DAYS * 86400_000);
  await prisma.doubtThread.update({ where: { id: t.id }, data: { pausedUntil: until } });
  await recordAudit({ actorUserId: userId, action: "doubt.pause", targetType: "Student", targetId: t.studentId, detail: { rollNo: t.student.rollNo, days } });
  announce(["doubts"], [userId, ...(t.student.account ? [t.student.account.userId] : [])]);
  return { paused: until !== null, pausedUntil: until?.toISOString() ?? null };
}

export type { Me };
