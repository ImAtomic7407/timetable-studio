import type { Message } from "@prisma/client";
import { prisma } from "../db/client.js";
import { cached } from "../cache/index.js";
import { recordAudit } from "./audit.js";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "./errors.js";
import { dayView, publishedTimetable } from "./attendance.js";
import { releaseCover } from "./cover.js";
import { shortDate, teacherOfUser } from "./leave.js";
import { notify, settle, usersWith } from "./notifications.js";

/**
 * Messages between a teacher and the office. Each teacher account has one
 * conversation with the office as a whole; anyone who arranges cover can read
 * and answer it. A teacher who cannot take a cover asks to be let off here,
 * with a reason, and the office either lets them off (the cover is released so
 * someone else can be put in) or asks them to keep it.
 */

/** Who arranges cover also answers teachers. */
const OFFICE_PERMISSION = "attendance.mark";
/** A reason shorter than this is not a reason. */
export const MIN_DECLINE_NOTE = 10;
const MAX_BODY = 1000;

export type MessageOut = {
  id: string;
  kind: "text" | "cover.accepted" | "cover.declined" | "cover.answer" | "notice";
  body: string;
  /** "teacher" when the teacher wrote it, "office" otherwise. */
  from: "teacher" | "office";
  authorName: string | null;
  coverId: string | null;
  createdAt: string;
  /** Read by the other side. */
  read: boolean;
};

export type CoverDecline = { note: string; at: string; answer: "keep" | null };

export type MyCover = {
  id: string;
  date: string;
  period: number;
  start: string;
  end: string;
  sectionId: string;
  sectionName: string;
  subjectName: string;
  roomName: string | null;
  absentName: string;
  /** The class has begun, so it can no longer be declined. */
  started: boolean;
  /** When the teacher said they will take it. */
  accepted: string | null;
  declined: CoverDecline | null;
};

type Row = Message & { author: { name: string } | null };

const toOut = (m: Row): MessageOut => {
  const fromTeacher = m.authorUserId === m.threadUserId;
  return {
    id: m.id,
    kind: m.kind as MessageOut["kind"],
    body: m.body,
    from: fromTeacher ? "teacher" : "office",
    authorName: m.author?.name ?? null,
    coverId: m.coverId,
    createdAt: m.createdAt.toISOString(),
    read: fromTeacher ? !!m.officeReadAt : !!m.teacherReadAt,
  };
};

// One thread per teacher, read by the teacher and the office alike.
const threadRows = (threadUserId: string) => cached(`messages:thread:${threadUserId}`, () => prisma.message.findMany({
  where: { threadUserId },
  orderBy: { createdAt: "asc" },
  include: { author: { select: { name: true } } },
}));

const preview = (s: string) => (s.length > 120 ? `${s.slice(0, 117)}…` : s);

function cleanBody(text: string, min = 1) {
  const body = text.trim();
  if (body.length < min) throw new ValidationError(min > 1 ? `Write at least ${min} characters` : "Write a message first");
  if (body.length > MAX_BODY) throw new ValidationError(`Keep it under ${MAX_BODY} characters`);
  return body;
}

/** The published timetable's teacher for this account, or a clear refusal. */
async function teacherFor(userId: string) {
  const teacher = await teacherOfUser(userId, await publishedTimetable());
  if (!teacher) throw new ForbiddenError("This account is not linked to a teacher in the published timetable");
  return teacher;
}

function declineOf(r: { declineNote: string | null; declinedAt: Date | null; declineAnswer: string | null }): CoverDecline | null {
  if (!r.declineNote || !r.declinedAt) return null;
  return { note: r.declineNote, at: r.declinedAt.toISOString(), answer: r.declineAnswer === "keep" ? "keep" : null };
}

// ---- The teacher's side ------------------------------------------------------------

export async function myThread(userId: string) {
  await teacherFor(userId);
  return (await threadRows(userId)).map(toOut);
}

/** Mark everything the office sent as read. */
export async function readMine(userId: string) {
  await prisma.message.updateMany({
    where: { threadUserId: userId, teacherReadAt: null, NOT: { authorUserId: userId } },
    data: { teacherReadAt: new Date() },
  });
  return myThread(userId);
}

export async function sendMine(userId: string, text: string) {
  const teacher = await teacherFor(userId);
  const body = cleanBody(text);
  const m = await prisma.message.create({ data: { threadUserId: userId, authorUserId: userId, body } });
  await notify(await usersWith(OFFICE_PERMISSION), {
    kind: "message.toOffice",
    title: `Message from ${teacher.name}`,
    body: preview(body),
    link: "messages",
    subjectId: m.id,
  });
  return myThread(userId);
}

/** The covers this teacher is down to take on a day (today by default). */
export async function myCovers(userId: string, date?: string, now = new Date()): Promise<MyCover[]> {
  const teacher = await teacherFor(userId);
  const view = await dayView(date, now);
  const rows = await prisma.coverAssignment.findMany({
    where: { date: view.date, coverKey: teacher.id, releasedAt: null },
    orderBy: { period: "asc" },
  });
  return rows.flatMap((r) => {
    const n = view.needsCover.find((x) => x.period === r.period && x.sectionId === r.sectionId);
    if (!n) return [];
    return [{
      id: r.id, date: r.date, period: r.period, start: n.start, end: n.end,
      sectionId: r.sectionId, sectionName: n.sectionName, subjectName: n.subjectName, roomName: n.roomName,
      absentName: r.absentName, started: n.started, accepted: r.acceptedAt?.toISOString() ?? null, declined: declineOf(r),
    }];
  });
}

/**
 * The covers named by these ids that are still this teacher's, as they stand
 * now — the conversation shows each cover's buttons under the office's note.
 */
export async function coversById(userId: string, ids: string[], now = new Date()): Promise<MyCover[]> {
  const teacher = await teacherFor(userId);
  const rows = await prisma.coverAssignment.findMany({
    where: { id: { in: ids }, coverKey: teacher.id, releasedAt: null },
    select: { id: true, date: true },
  });
  const want = new Set(rows.map((r) => r.id));
  const days = await Promise.all([...new Set(rows.map((r) => r.date))].map((d) => myCovers(userId, d, now)));
  return days.flat().filter((c) => want.has(c.id));
}

/** Say "I'll take it". A cover is the teacher's anyway; this tells the office they have seen it. */
export async function acceptCover(userId: string, coverId: string, now = new Date()) {
  const teacher = await teacherFor(userId);
  const row = await prisma.coverAssignment.findUnique({ where: { id: coverId } });
  if (!row || row.coverKey !== teacher.id) throw new NotFoundError("Cover", coverId);
  if (row.releasedAt) throw new ConflictError("This cover is no longer yours");
  if (!row.acceptedAt) {
    const view = await dayView(row.date, now);
    const need = view.needsCover.find((x) => x.period === row.period && x.sectionId === row.sectionId);
    const asked = !!row.declinedAt && !row.declineAnswer;
    // Taking it after asking to be let off withdraws the request.
    await prisma.coverAssignment.update({
      where: { id: row.id },
      data: { acceptedAt: now, ...(asked ? { declineNote: null, declinedAt: null } : {}) },
    });
    await prisma.message.create({
      data: {
        threadUserId: userId, authorUserId: userId, kind: "cover.accepted", coverId: row.id,
        body: `I’ll take period ${row.period}${need ? ` (${need.sectionName})` : ""} on ${shortDate(row.date)}.${asked ? " Please ignore my earlier request." : ""}`,
      },
    });
    if (asked) await settle(row.id, "cover.declined");
    await recordAudit({ action: "cover.accept", actorUserId: userId, targetType: "cover", targetId: row.id, detail: { period: row.period, date: row.date } });
  }
  return coversById(userId, [row.id], now);
}

/** Ask the office to be let off a cover. The cover stays until the office answers. */
export async function declineCover(userId: string, coverId: string, note: string, now = new Date()) {
  const teacher = await teacherFor(userId);
  const row = await prisma.coverAssignment.findUnique({ where: { id: coverId } });
  if (!row || row.coverKey !== teacher.id) throw new NotFoundError("Cover", coverId);
  if (row.releasedAt) throw new ConflictError("This cover is no longer yours");
  const view = await dayView(row.date, now);
  const need = view.needsCover.find((x) => x.period === row.period && x.sectionId === row.sectionId);
  if (!need || need.started) throw new ConflictError("The class has already begun");
  if (row.declinedAt && !row.declineAnswer) throw new ConflictError("You have already asked; the office will answer");
  const body = cleanBody(note, MIN_DECLINE_NOTE);

  await prisma.coverAssignment.update({
    where: { id: row.id },
    data: { declineNote: body, declinedAt: now, declineAnswer: null, answeredAt: null, acceptedAt: null },
  });
  await prisma.message.create({
    data: { threadUserId: userId, authorUserId: userId, kind: "cover.declined", body, coverId: row.id },
  });
  await recordAudit({ action: "cover.decline", actorUserId: userId, targetType: "cover", targetId: row.id, detail: { period: row.period, date: row.date } });
  await notify(await usersWith(OFFICE_PERMISSION), {
    kind: "cover.declined",
    title: `${teacher.name} can’t take the cover in period ${row.period} (${need.sectionName})`,
    body: preview(body),
    link: "messages",
    subjectId: row.id,
  });
  return myCovers(userId, row.date, now);
}

// ---- The office's side --------------------------------------------------------------

export type ThreadSummary = {
  userId: string;
  name: string;
  last: MessageOut;
  /** Lines from the teacher the office has not read. */
  unread: number;
  /** A cover the teacher asked to be let off, still unanswered. */
  waiting: boolean;
};

/** Covers asked about and not yet answered, among these ids (or all). */
async function waitingCovers(ids?: string[]) {
  const rows = await prisma.coverAssignment.findMany({
    where: { declinedAt: { not: null }, declineAnswer: null, releasedAt: null, ...(ids ? { id: { in: ids } } : {}) },
    select: { id: true },
  });
  return new Set(rows.map((c) => c.id));
}

export async function threads(): Promise<ThreadSummary[]> {
  const rows = await prisma.message.findMany({
    orderBy: { createdAt: "desc" },
    include: { author: { select: { name: true } }, thread: { select: { name: true } } },
  });
  const byUser = new Map<string, typeof rows>();
  for (const r of rows) byUser.set(r.threadUserId, [...(byUser.get(r.threadUserId) ?? []), r]);
  const waiting = await waitingCovers();
  const list = [...byUser].map(([userId, msgs]): ThreadSummary => ({
    userId,
    name: msgs[0].thread.name,
    last: toOut(msgs[0]),
    unread: msgs.filter((m) => m.authorUserId === userId && !m.officeReadAt).length,
    waiting: msgs.some((m) => m.kind === "cover.declined" && !!m.coverId && waiting.has(m.coverId)),
  }));
  return list.sort((a, b) => Number(b.waiting) - Number(a.waiting) || b.last.createdAt.localeCompare(a.last.createdAt));
}

export type OfficeThread = {
  userId: string;
  name: string;
  messages: MessageOut[];
  /** Covers in this thread still waiting on an answer. */
  waiting: string[];
};

export async function thread(threadUserId: string): Promise<OfficeThread> {
  const user = await prisma.user.findUnique({ where: { id: threadUserId }, select: { name: true } });
  if (!user) throw new NotFoundError("Teacher account", threadUserId);
  const rows = await threadRows(threadUserId);
  const asked = rows.filter((m) => m.kind === "cover.declined" && m.coverId).map((m) => m.coverId!);
  const waiting = asked.length ? [...(await waitingCovers(asked))] : [];
  return { userId: threadUserId, name: user.name, messages: rows.map(toOut), waiting };
}

/** Mark the teacher's lines as read by the office. */
export async function readThread(threadUserId: string) {
  await prisma.message.updateMany({
    where: { threadUserId, authorUserId: threadUserId, officeReadAt: null },
    data: { officeReadAt: new Date() },
  });
  return thread(threadUserId);
}

export async function sendToTeacher(threadUserId: string, text: string, actorUserId: string) {
  const user = await prisma.user.findUnique({ where: { id: threadUserId }, select: { id: true } });
  if (!user) throw new NotFoundError("Teacher account", threadUserId);
  const body = cleanBody(text);
  const m = await prisma.message.create({ data: { threadUserId, authorUserId: actorUserId, body } });
  await notify([threadUserId], {
    kind: "message.toTeacher",
    title: "The office replied",
    body: preview(body),
    link: "messages",
    subjectId: m.id,
  });
  return readThread(threadUserId);
}

/**
 * Answer a teacher who asked to be let off a cover. "let_off" releases the
 * cover (the class shows as needing cover again); "keep" asks them to take it.
 */
export async function answerDecline(coverId: string, answer: "let_off" | "keep", note: string | undefined, actorUserId: string) {
  const row = await prisma.coverAssignment.findUnique({ where: { id: coverId } });
  if (!row || !row.declinedAt) throw new NotFoundError("Request to be let off", coverId);
  if (row.declineAnswer || row.releasedAt) throw new ConflictError("This has already been answered");
  const asked = await prisma.message.findFirst({
    where: { coverId, kind: "cover.declined" }, orderBy: { createdAt: "desc" }, select: { threadUserId: true },
  });
  const extra = note?.trim() ? ` ${note.trim()}` : "";
  const body = answer === "let_off"
    ? `You’re let off the cover in period ${row.period} on ${row.date}. Someone else will take it.${extra}`
    : `Please keep the cover in period ${row.period} on ${row.date}.${extra}`;

  await prisma.coverAssignment.update({ where: { id: row.id }, data: { declineAnswer: answer, answeredAt: new Date() } });
  if (asked) {
    await prisma.message.create({ data: { threadUserId: asked.threadUserId, authorUserId: actorUserId, kind: "cover.answer", body, coverId } });
  }
  await recordAudit({ action: "cover.answer", actorUserId, targetType: "cover", targetId: row.id, detail: { answer } });
  await settle(row.id, "cover.declined");
  if (answer === "let_off") {
    await releaseCover(row.id, "declined", actorUserId);
  } else if (asked) {
    await notify([asked.threadUserId], {
      kind: "cover.kept",
      title: `Please keep the cover in period ${row.period}`,
      body: note?.trim() || "The office could not find anyone else.",
      link: "messages",
      subjectId: row.id,
    });
  }
  return asked ? readThread(asked.threadUserId) : null;
}
