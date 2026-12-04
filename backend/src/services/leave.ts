import type { LeavePart, LeaveRequest, LeaveStatus, Prisma } from "@prisma/client";
import type { Timetable } from "@core";
import { prisma } from "../db/client.js";
import { recordAudit } from "./audit.js";
import { checkDate, localDate, publishedTimetable } from "./attendance.js";
import { noteInThread, notify, settle, usersWith } from "./notifications.js";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "./errors.js";
import { teacherIdFor } from "./teacherKeys.js";

/**
 * Teacher leave. A teacher asks for leave from their own account; the request
 * waits for whoever answers leave (the registrar) and both sides are told of
 * each step. The registrar can also add leave for any teacher, approved at
 * once. Approved leave is what attendance reads to show a teacher on leave.
 *
 * Teachers are named as in attendance: the published timetable's teacher id.
 */

export type LeavePartOut = "full" | "first_half" | "second_half";
export type LeaveStatusOut = "pending" | "approved" | "declined" | "cancelled";

const PART_OUT: Record<LeavePart, LeavePartOut> = { FULL: "full", FIRST_HALF: "first_half", SECOND_HALF: "second_half" };
const PART_IN: Record<LeavePartOut, LeavePart> = { full: "FULL", first_half: "FIRST_HALF", second_half: "SECOND_HALF" };
const STATUS_OUT: Record<LeaveStatus, LeaveStatusOut> = {
  PENDING: "pending",
  APPROVED: "approved",
  DECLINED: "declined",
  CANCELLED: "cancelled",
};

export type LeaveOut = {
  id: string;
  teacherKey: string;
  teacherName: string;
  fromDate: string;
  toDate: string;
  part: LeavePartOut;
  reason: string;
  status: LeaveStatusOut;
  /** Asked for by the teacher themself (rather than added by the registrar). */
  askedByTeacher: boolean;
  requestedBy: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string;
  createdAt: string;
};

export type LeaveInput = {
  fromDate: string;
  toDate?: string;
  part?: LeavePartOut;
  reason?: string;
};

const MAX_DAYS = 60;

// ---- Who is who ------------------------------------------------------------------

/** The published timetable's teacher for a teacher account, or null. */
export async function teacherOfUser(userId: string, tt: Timetable | null) {
  if (!tt) return null;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { teacherAccount: { select: { teacher: { select: { keys: { select: { key: true } } } } } } },
  });
  const keys = new Set(user?.teacherAccount?.teacher.keys.map((k) => k.key));
  return tt.config.teachers.find((t) => keys.has(t.id)) ?? null;
}

/** The accounts that belong to a timetable teacher (usually one). */
export async function accountsOf(teacherKey: string): Promise<string[]> {
  const users = await prisma.user.findMany({
    where: { isActive: true, teacherAccount: { teacher: { keys: { some: { key: teacherKey } } } } },
    select: { id: true },
  });
  return users.map((u) => u.id);
}

async function namesOf(ids: (string | null)[]) {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  const users = list.length ? await prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, name: true } }) : [];
  return new Map(users.map((u) => [u.id, u.name]));
}

async function outAll(rows: LeaveRequest[]): Promise<LeaveOut[]> {
  const names = await namesOf(rows.flatMap((r) => [r.requestedByUserId, r.decidedByUserId]));
  const teacherAccounts = new Map<string, string[]>();
  for (const key of new Set(rows.map((r) => r.teacherKey))) teacherAccounts.set(key, await accountsOf(key));
  return rows.map((r) => ({
    id: r.id,
    teacherKey: r.teacherKey,
    teacherName: r.teacherName,
    fromDate: r.fromDate,
    toDate: r.toDate,
    part: PART_OUT[r.part],
    reason: r.reason,
    status: STATUS_OUT[r.status],
    askedByTeacher: !!r.requestedByUserId && (teacherAccounts.get(r.teacherKey) ?? []).includes(r.requestedByUserId),
    requestedBy: r.requestedByUserId ? names.get(r.requestedByUserId) ?? null : null,
    decidedBy: r.decidedByUserId ? names.get(r.decidedByUserId) ?? null : null,
    decidedAt: r.decidedAt?.toISOString() ?? null,
    decisionNote: r.decisionNote,
    createdAt: r.createdAt.toISOString(),
  }));
}

const one = async (r: LeaveRequest) => (await outAll([r]))[0];

// ---- Wording ------------------------------------------------------------------------

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const shortDate = (d: string) => {
  const [, m, day] = d.split("-").map(Number);
  return `${day} ${MONTHS[m - 1]}`;
};
const PART_WORDS: Record<LeavePart, string> = { FULL: "", FIRST_HALF: " (morning)", SECOND_HALF: " (afternoon)" };

/** "21 Sep", "21 Sep (morning)" or "21 – 23 Sep". */
export function describeDates(r: Pick<LeaveRequest, "fromDate" | "toDate" | "part">) {
  if (r.fromDate === r.toDate) return shortDate(r.fromDate) + PART_WORDS[r.part];
  return `${shortDate(r.fromDate)} – ${shortDate(r.toDate)}`;
}

// ---- Checks -------------------------------------------------------------------------

function cleanInput(input: LeaveInput) {
  const fromDate = input.fromDate;
  const toDate = input.toDate || fromDate;
  checkDate(fromDate);
  checkDate(toDate);
  if (toDate < fromDate) throw new ValidationError("The last day of leave is before the first");
  const days = (new Date(toDate).getTime() - new Date(fromDate).getTime()) / 86_400_000 + 1;
  if (days > MAX_DAYS) throw new ValidationError(`Leave can be at most ${MAX_DAYS} days at a time`);
  const part = PART_IN[input.part ?? "full"];
  if (part !== "FULL" && fromDate !== toDate) throw new ValidationError("Half a day of leave is for a single day");
  const reason = (input.reason ?? "").trim();
  if (reason.length > 300) throw new ValidationError("Keep the reason under 300 characters");
  return { fromDate, toDate, part, reason };
}

/**
 * Check and save one teacher's leave with nobody else doing the same for that teacher
 * at that moment, so two overlapping requests sent together cannot both get through.
 * The lock is held until the transaction ends.
 */
function forTeacher<T>(teacherKey: string, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`leave:${teacherKey}`}))`;
    return work(tx);
  });
}

/** Refuse leave that overlaps leave the teacher already has or has asked for. */
async function checkOverlap(db: Prisma.TransactionClient, teacherKey: string, c: { fromDate: string; toDate: string; part: LeavePart }, exceptId?: string) {
  const clash = await db.leaveRequest.findMany({
    where: {
      teacherKey,
      ...(exceptId ? { id: { not: exceptId } } : {}),
      status: { in: ["PENDING", "APPROVED"] },
      fromDate: { lte: c.toDate },
      toDate: { gte: c.fromDate },
    },
  });
  // A morning and an afternoon on the same day do not clash.
  const real = clash.filter((x) => !(x.part !== "FULL" && c.part !== "FULL" && x.part !== c.part));
  if (real.length) {
    const x = real[0];
    throw new ConflictError(
      `There is already ${x.status === "PENDING" ? "a request for" : "leave on"} ${describeDates(x)} for this teacher`,
    );
  }
}

// ---- Asking, adding, answering ---------------------------------------------------------

/** A teacher asks for leave for themself. It waits for the registrar. */
export async function requestLeave(input: LeaveInput, userId: string, now = new Date()): Promise<LeaveOut> {
  const tt = await publishedTimetable();
  const teacher = await teacherOfUser(userId, tt);
  if (!teacher) throw new ForbiddenError("Your account is not linked to a teacher on the published timetable");
  const c = cleanInput(input);
  if (c.fromDate < localDate(now)) throw new ValidationError("Leave can't start in the past — ask the registrar to record it");
  const row = await forTeacher(teacher.id, async (tx) => {
    await checkOverlap(tx, teacher.id, c);
    return tx.leaveRequest.create({
      data: { teacherKey: teacher.id, teacherId: await teacherIdFor(teacher.id, teacher.name, tx), teacherName: teacher.name, ...c, status: "PENDING", requestedByUserId: userId },
    });
  });
  const approvers = (await usersWith("leave.approve")).filter((id) => id !== userId);
  await notify(approvers, {
    kind: "leave.requested",
    title: `${teacher.name} asks for leave on ${describeDates(row)}`,
    body: c.reason,
    link: "leave",
    subjectId: row.id,
  });
  await noteInThread([userId], `Asked for leave on ${describeDates(row)}${c.reason ? ` — ${c.reason}` : ""}.`, userId);
  await recordAudit({ action: "leave.request", actorUserId: userId, targetType: "leave", targetId: row.id, detail: { teacher: teacher.id, ...c } });
  return one(row);
}

/** The registrar records leave for a teacher. It is approved at once. */
export async function addLeave(input: LeaveInput & { teacherKey: string }, actorUserId: string, now = new Date()): Promise<LeaveOut> {
  const tt = await publishedTimetable();
  const teacher = tt?.config.teachers.find((t) => t.id === input.teacherKey);
  if (!teacher) throw new NotFoundError("Teacher", input.teacherKey);
  const c = cleanInput(input);
  const row = await forTeacher(teacher.id, async (tx) => {
    await checkOverlap(tx, teacher.id, c);
    return tx.leaveRequest.create({
      data: {
        teacherKey: teacher.id,
        teacherId: await teacherIdFor(teacher.id, teacher.name, tx),
        teacherName: teacher.name,
        ...c,
        status: "APPROVED",
        requestedByUserId: actorUserId,
        decidedByUserId: actorUserId,
        decidedAt: now,
      },
    });
  });
  const accounts = await accountsOf(teacher.id);
  await noteInThread(accounts, `The office has put you on leave for ${describeDates(row)}${c.reason ? ` — ${c.reason}` : ""}. Your classes will be covered.`, actorUserId);
  await notify(accounts, {
    kind: "leave.added",
    title: `Leave recorded for you on ${describeDates(row)}`,
    body: c.reason,
    link: "myleave",
    subjectId: row.id,
  });
  await recordAudit({ action: "leave.add", actorUserId, targetType: "leave", targetId: row.id, detail: { teacher: teacher.id, ...c } });
  return one(row);
}

/** Approve or decline a waiting request. The teacher is told the answer. */
export async function decideLeave(
  id: string,
  decision: { approve: boolean; note?: string },
  actorUserId: string,
  now = new Date(),
): Promise<LeaveOut> {
  const row = await prisma.leaveRequest.findUnique({ where: { id } });
  if (!row) throw new NotFoundError("Leave", id);
  if (row.status !== "PENDING") throw new ConflictError(`This request was already ${STATUS_OUT[row.status]}`);
  const note = (decision.note ?? "").trim().slice(0, 300);
  const updated = await forTeacher(row.teacherKey, async (tx) => {
    if (decision.approve) await checkOverlap(tx, row.teacherKey, row, row.id);
    // Answered by someone else at the same moment: the first answer stands.
    const r = await tx.leaveRequest.updateMany({
      where: { id, status: "PENDING" },
      data: { status: decision.approve ? "APPROVED" : "DECLINED", decidedByUserId: actorUserId, decidedAt: now, decisionNote: note },
    });
    if (r.count === 0) throw new ConflictError("Someone else answered this request at the same moment — reload to see their answer");
    return tx.leaveRequest.findUniqueOrThrow({ where: { id } });
  });
  await settle(id, "leave.requested");
  await noteInThread(await accountsOf(row.teacherKey),
    `Your leave on ${describeDates(row)} was ${decision.approve ? "approved" : "declined"}${note ? ` — ${note}` : "."}`, actorUserId);
  await notify([row.requestedByUserId], {
    kind: decision.approve ? "leave.approved" : "leave.declined",
    title: `Your leave on ${describeDates(row)} was ${decision.approve ? "approved" : "declined"}`,
    body: note,
    link: "myleave",
    subjectId: id,
  });
  await recordAudit({
    action: decision.approve ? "leave.approve" : "leave.decline",
    actorUserId,
    targetType: "leave",
    targetId: id,
    detail: { teacher: row.teacherKey, note },
  });
  return one(updated);
}

/**
 * Take back leave. A teacher may withdraw their own request only while it is
 * still waiting; once the office has approved it, only the office can cancel it
 * (the day's covers were planned around it). The other side is told.
 */
export async function cancelLeave(
  id: string,
  who: { userId: string; canApprove: boolean },
  now = new Date(),
): Promise<LeaveOut> {
  const row = await prisma.leaveRequest.findUnique({ where: { id } });
  if (!row) throw new NotFoundError("Leave", id);
  const mine = (await accountsOf(row.teacherKey)).includes(who.userId);
  if (!mine && !who.canApprove) throw new NotFoundError("Leave", id);
  if (row.status !== "PENDING" && row.status !== "APPROVED") throw new ConflictError(`This leave was already ${STATUS_OUT[row.status]}`);
  if (row.status === "APPROVED" && !who.canApprove) throw new ConflictError("This leave is already approved. Ask the office to cancel it");
  if (row.status === "APPROVED" && row.toDate < localDate(now)) throw new ConflictError("This leave is over; it stays on the record");

  const updated = await prisma.leaveRequest.update({
    where: { id },
    data: { status: "CANCELLED", decidedByUserId: who.userId, decidedAt: now },
  });
  await settle(id, "leave.requested");
  const title = mine
    ? `${row.teacherName} cancelled ${row.status === "PENDING" ? "their request for" : "their leave on"} ${describeDates(row)}`
    : `Your leave on ${describeDates(row)} was cancelled`;
  // A request nobody answered yet needs no follow-up for the registrar.
  const tell = mine
    ? row.status === "APPROVED" ? (await usersWith("leave.approve")).filter((u) => u !== who.userId) : []
    : await accountsOf(row.teacherKey);
  await noteInThread(await accountsOf(row.teacherKey), mine
    ? `Cancelled ${row.status === "PENDING" ? "my request for leave on" : "my leave on"} ${describeDates(row)}.`
    : `The office cancelled your leave on ${describeDates(row)}. You are expected in as usual.`, who.userId);
  await notify(tell, { kind: "leave.cancelled", title, link: mine ? "leave" : "myleave", subjectId: id });
  await recordAudit({ action: "leave.cancel", actorUserId: who.userId, targetType: "leave", targetId: id, detail: { teacher: row.teacherKey, was: STATUS_OUT[row.status] } });
  return one(updated);
}

// ---- Reading --------------------------------------------------------------------------

/**
 * For the registrar: every waiting request, and leave (of any answer) that
 * ends on or after `since` (default: 30 days back), soonest first.
 */
export async function listLeave(opts: { since?: string; teacherKey?: string } = {}, now = new Date()) {
  const back = new Date(now);
  back.setDate(back.getDate() - 30);
  const since = opts.since ?? localDate(back);
  checkDate(since);
  const rows = await prisma.leaveRequest.findMany({
    where: {
      ...(opts.teacherKey ? { teacherKey: opts.teacherKey } : {}),
      OR: [{ status: "PENDING" }, { toDate: { gte: since } }],
    },
    orderBy: [{ fromDate: "asc" }, { createdAt: "asc" }],
  });
  return { today: localDate(now), leave: await outAll(rows) };
}

/** For a teacher: who they are on the timetable, and their own leave, newest first. */
export async function myLeave(userId: string, now = new Date()) {
  const teacher = await teacherOfUser(userId, await publishedTimetable());
  if (!teacher) return { today: localDate(now), teacher: null, leave: [] as LeaveOut[] };
  const rows = await prisma.leaveRequest.findMany({
    where: { teacherKey: teacher.id },
    orderBy: [{ fromDate: "desc" }],
    take: 60,
  });
  return { today: localDate(now), teacher: { key: teacher.id, name: teacher.name }, leave: await outAll(rows) };
}
