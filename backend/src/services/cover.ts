import { Prisma, type CoverAssignment } from "@prisma/client";
import { DEFAULT_COVER_WEIGHTS, parseCellKey, rankCover, type CoverCandidate, type CoverWeights } from "@core";
import { prisma } from "../db/client.js";
import { recordAudit } from "./audit.js";
import { ConflictError, NotFoundError, ValidationError } from "./errors.js";
import { teacherIdFor } from "./teacherKeys.js";
import { dayView, localDate, publishedTimetable, type AttendanceDayView, type AttendanceTeacher, type NeedsCover } from "./attendance.js";
import { accountsOf, shortDate } from "./leave.js";
import { noteInThread, notify } from "./notifications.js";

/**
 * Cover for absent teachers. The day's classes needing cover come from
 * attendance and approved leave; for each one the free teachers are ranked by
 * the college's cover weights, and the registrar assigns one. A teacher who
 * arrives before their class begins takes it back: the cover is released and
 * the cover teacher told.
 */

// ---- Settings -----------------------------------------------------------------

export async function getSettings(): Promise<CoverWeights> {
  const row = await prisma.coverSettings.findUnique({ where: { id: "default" } });
  if (!row) return { ...DEFAULT_COVER_WEIGHTS };
  const { teachesClass, workload, sameSubject, sameStream, heavyAt } = row;
  return { teachesClass, workload, sameSubject, sameStream, heavyAt };
}

export async function saveSettings(input: Partial<CoverWeights> & { reset?: boolean }, actorUserId?: string) {
  const next = input.reset ? { ...DEFAULT_COVER_WEIGHTS } : { ...(await getSettings()), ...stripUndefined(input) };
  for (const k of ["teachesClass", "workload", "sameSubject", "sameStream"] as const) {
    if (!Number.isInteger(next[k]) || next[k] < 0 || next[k] > 100) throw new ValidationError(`${k} must be a whole number from 0 to 100`);
  }
  if (!Number.isInteger(next.heavyAt) || next.heavyAt < 1 || next.heavyAt > 8) {
    throw new ValidationError("A full day must be between 1 and 8 periods");
  }
  if (next.teachesClass + next.workload + next.sameSubject + next.sameStream === 0) {
    throw new ValidationError("At least one weight must be above 0");
  }
  await prisma.coverSettings.upsert({
    where: { id: "default" },
    create: { id: "default", ...next, updatedByUserId: actorUserId ?? null },
    update: { ...next, updatedByUserId: actorUserId ?? null },
  });
  await recordAudit({ action: "cover.settings", actorUserId, targetType: "cover", targetId: "default", detail: next });
  return next;
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([k, v]) => v !== undefined && k !== "reset")) as Partial<T>;
}

// ---- The day ------------------------------------------------------------------

export type CoverSuggestion = CoverCandidate & { department: string };

/** A teacher who cannot take this class, and why. */
export type CoverUnavailable = { teacherId: string; name: string; department: string; why: string };

/** How many of the best teachers are shown straight away; the rest are a click away. */
export const BEST_SHOWN = 6;

export type CoverItem = NeedsCover & {
  cover: {
    id: string; teacherKey: string; teacherName: string;
    /** The cover teacher asked to be let off, and why; null when not asked. */
    declined: { note: string; at: string; answer: "keep" | null } | null;
  } | null;
  /** The best teachers free to cover, best first. */
  suggestions: CoverSuggestion[];
  /** Every other teacher free to cover, best first. */
  more: CoverSuggestion[];
  /** Everyone else, with the reason they cannot. */
  unavailable: CoverUnavailable[];
};

/** One class in the day's grid, so the page can lay the day out like the editor. */
export type CoverGridCell = { sectionId: string; period: number; subject: string; teacherName: string };

export type ReleasedCover = {
  id: string;
  period: number;
  sectionId: string;
  sectionName: string;
  absentName: string;
  coverName: string;
  reason: string;
  releasedAt: string;
};

export type CoverDay = {
  date: string;
  isToday: boolean;
  weekday: string | null;
  timetable: { id: string; name: string } | null;
  weights: CoverWeights;
  items: CoverItem[];
  released: ReleasedCover[];
  /** The day's periods, classes and lessons, for the grid layout. */
  grid: {
    periods: { n: number; start: string; end: string }[];
    lunchAfter: number;
    sections: { id: string; name: string }[];
    cells: CoverGridCell[];
  };
};

const slotOf = (period: number, sectionId: string) => `${period}|${sectionId}`;

/** Whether a teacher is away for that period: marked on leave, or approved leave for that part of the day. */
function awayAt(t: AttendanceTeacher | undefined, period: number, lunchAfter: number) {
  if (!t) return false;
  return t.status === "on_leave" || t.leave === "full" ||
    (t.leave === "first_half" && period <= lunchAfter) || (t.leave === "second_half" && period > lunchAfter);
}

/**
 * Release every live cover that has not begun and is no longer wanted: the
 * class's own teacher came in (or their leave was taken back), or the teacher
 * covering it is now away then. A class already under way keeps its cover.
 * Not having scanned in yet is not "away" — only leave is.
 */
async function reconcile(view: AttendanceDayView, now: Date, actorUserId?: string) {
  const live = await prisma.coverAssignment.findMany({ where: { date: view.date, releasedAt: null } });
  if (!live.length) return;
  const still = new Set(view.needsCover.map((n) => slotOf(n.period, n.sectionId)));
  const started = await startedPeriods(view.date, now);
  const lunchAfter = (await publishedTimetable())?.config.grid.lunchAfter ?? 0;
  const byKey = new Map(view.teachers.map((t) => [t.key, t]));
  for (const a of live) {
    if (started.has(a.period)) continue;
    if (!still.has(slotOf(a.period, a.sectionId))) await release(a, "arrived", actorUserId);
    else if (awayAt(byKey.get(a.coverKey), a.period, lunchAfter)) await release(a, "away", actorUserId);
  }
}

/** Periods of that date that have begun (all of them for a past date). */
async function startedPeriods(date: string, now: Date): Promise<Set<number>> {
  const tt = await publishedTimetable();
  const today = localDate(now);
  const clock = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const out = new Set<number>();
  for (const p of tt?.config.grid.periods ?? []) {
    if (date < today || (date === today && !!p.start && p.start <= clock)) out.add(p.n);
  }
  return out;
}

export type ReleaseReason = "arrived" | "taken_back" | "replaced" | "declined" | "away";

/** Someone else changed the same cover at the same moment. */
const STALE_COVER = "Someone else changed this cover at the same moment — reload and try again";

/** Mark a live cover released; false if it was already released (by someone else). */
async function markReleased(db: Prisma.TransactionClient, id: string, reason: ReleaseReason): Promise<boolean> {
  const r = await db.coverAssignment.updateMany({ where: { id, releasedAt: null }, data: { releasedAt: new Date(), releaseReason: reason } });
  return r.count === 1;
}

async function release(a: CoverAssignment, reason: ReleaseReason, actorUserId?: string) {
  // Released twice at the same moment: only the first one tells the teacher.
  if (!(await markReleased(prisma, a.id, reason))) return;
  await announceRelease(a, reason, actorUserId);
}

async function announceRelease(a: CoverAssignment, reason: ReleaseReason, actorUserId?: string) {
  await recordAudit({ action: "cover.release", actorUserId, targetType: "cover", targetId: a.id, detail: { reason, date: a.date, period: a.period } });
  const why = reason === "arrived" ? `${a.absentName} has come in and takes the class.`
    : reason === "declined" ? "The office has let you off; someone else will take it."
    : reason === "away" ? "You are on leave then, so someone else will take it."
    : "The cover was taken back.";
  const accounts = await accountsOf(a.coverKey);
  // A cover the teacher asked off is answered in the thread already.
  if (reason !== "declined") {
    await noteInThread(accounts, `You no longer need to cover period ${a.period} on ${shortDate(a.date)}. ${why}`, actorUserId, a.id);
  }
  await notify(accounts, {
    kind: "cover.released",
    title: `No longer needed: cover in period ${a.period} on ${a.date}`,
    body: why,
    link: "myweek",
    subjectId: a.id,
  });
}

export async function coverDay(date?: string, now = new Date(), actorUserId?: string): Promise<CoverDay> {
  return (await build(date, now, actorUserId)).day;
}

async function build(date: string | undefined, now: Date, actorUserId?: string) {
  const view = await dayView(date, now);
  await reconcile(view, now, actorUserId);
  const [tt, weights, rows] = await Promise.all([
    publishedTimetable(),
    getSettings(),
    prisma.coverAssignment.findMany({ where: { date: view.date }, orderBy: { createdAt: "asc" } }),
  ]);
  const live = rows.filter((r) => !r.releasedAt);
  const liveAt = new Map(live.map((r) => [slotOf(r.period, r.sectionId), r]));

  // Only a teacher marked in today can cover. Away all day or for that half: on leave.
  const status = new Map(view.teachers.map((t) => [t.key, t]));
  const lunchAfter = tt?.config.grid.lunchAfter ?? 0;
  const onLeaveAt = (key: string, period: number) => awayAt(status.get(key), period, lunchAfter);
  const coversOf = new Map<string, number>();
  for (const r of live) coversOf.set(r.coverKey, (coversOf.get(r.coverKey) ?? 0) + 1);

  const isIn = (key: string) => {
    const s = status.get(key)?.status;
    return s === "on_time" || s === "late" || s === "half_day";
  };
  const sectionName = (id: string) => tt?.config.sections.find((s) => s.id === id)?.name ?? id;

  /** Every teacher marked in and free to cover this class, best first. */
  const rank = (n: NeedsCover): CoverSuggestion[] => {
    if (!tt || !view.weekday) return [];
    const a = liveAt.get(slotOf(n.period, n.sectionId));
    const away = new Set(view.teachers.filter((t) => !isIn(t.key) || onLeaveAt(t.key, n.period)).map((t) => t.key));
    // A teacher whose own classes need cover is away, whatever they have on this period.
    for (const other of view.needsCover) away.add(other.teacherKey);
    const busy = new Set(live.filter((r) => r.period === n.period && r !== a).map((r) => r.coverKey));
    const extra = new Map(coversOf);
    if (a) extra.set(a.coverKey, (extra.get(a.coverKey) ?? 1) - 1);
    return rankCover(tt.cells, tt.config, {
      day: view.weekday, period: n.period, sectionId: n.sectionId, absentTeacherId: n.teacherKey,
    }, { away, busy, extra, weights })
      .map((c) => ({ ...c, department: tt.config.teachers.find((t) => t.id === c.teacherId)?.department ?? "" }));
  };

  /** Why a teacher cannot cover this class, or null if they can. */
  const whyNot = (n: NeedsCover, key: string): string | null => {
    if (!tt || !view.weekday) return "No classes that day";
    const t = tt.config.teachers.find((x) => x.id === key);
    if (!t) return "Not in this timetable";
    if (t.pool) return "Stands in for another department";
    if (key === n.teacherKey) return "Teacher of this class";
    if (!isIn(key)) return status.get(key)?.status === "on_leave" || onLeaveAt(key, n.period) ? "On leave" : "Not marked in today";
    if (onLeaveAt(key, n.period)) return "On leave this period";
    if (view.needsCover.some((o) => o.teacherKey === key)) return "Own classes need cover";
    const own = Object.entries(tt.cells).find(([k, c]) => {
      if (c?.teacherId !== key || !c.subjectId) return false;
      const at = parseCellKey(k);
      return at.day === view.weekday && at.period === n.period;
    });
    if (own) return `Teaching ${sectionName(parseCellKey(own[0]).sectionId)}`;
    const covering = live.find((r) => r.coverKey === key && r.period === n.period && r.sectionId !== n.sectionId);
    if (covering) return `Covering ${sectionName(covering.sectionId)}`;
    if (t.unavailable.some((u) => u.day === view.weekday && u.period === n.period)) return "Not available this period";
    return null;
  };

  const items: CoverItem[] = view.needsCover.map((n) => {
    const a = liveAt.get(slotOf(n.period, n.sectionId));
    const free = rank(n);
    const freeIds = new Set(free.map((c) => c.teacherId));
    const unavailable = (tt?.config.teachers ?? [])
      .filter((t) => !t.pool && t.id !== n.teacherKey && !freeIds.has(t.id))
      .map((t) => ({ teacherId: t.id, name: t.name, department: t.department, why: whyNot(n, t.id) ?? "Not free this period" }))
      .sort((x, y) => x.name.localeCompare(y.name));
    return {
      ...n,
      cover: a ? {
        id: a.id, teacherKey: a.coverKey, teacherName: a.coverName,
        declined: a.declineNote && a.declinedAt
          ? { note: a.declineNote, at: a.declinedAt.toISOString(), answer: a.declineAnswer === "keep" ? "keep" as const : null }
          : null,
      } : null,
      suggestions: free.slice(0, BEST_SHOWN),
      more: free.slice(BEST_SHOWN),
      unavailable,
    };
  });

  const cells: CoverGridCell[] = [];
  if (tt && view.weekday) {
    for (const [k, c] of Object.entries(tt.cells)) {
      if (!c?.subjectId) continue;
      const at = parseCellKey(k);
      if (at.day !== view.weekday) continue;
      const subject = tt.config.subjects.find((s) => s.id === c.subjectId);
      cells.push({
        sectionId: at.sectionId,
        period: at.period,
        subject: subject?.code || subject?.name || c.subjectId,
        teacherName: tt.config.teachers.find((t) => t.id === c.teacherId)?.name ?? "",
      });
    }
  }

  const day: CoverDay = {
    date: view.date,
    isToday: view.isToday,
    weekday: view.weekday,
    timetable: view.timetable,
    weights,
    items,
    released: rows.filter((r) => r.releasedAt).map((r) => ({
      id: r.id, period: r.period, sectionId: r.sectionId,
      sectionName: tt?.config.sections.find((s) => s.id === r.sectionId)?.name ?? r.sectionId, absentName: r.absentName, coverName: r.coverName,
      reason: r.releaseReason ?? "", releasedAt: r.releasedAt!.toISOString(),
    })),
    grid: {
      periods: (tt?.config.grid.periods ?? []).map((p) => ({ n: p.n, start: p.start, end: p.end })),
      lunchAfter,
      sections: (tt?.config.sections ?? []).map((s) => ({ id: s.id, name: s.name })),
      cells,
    },
  };
  return { day, rank, whyNot };
}

// ---- Assigning ------------------------------------------------------------------

export type AssignInput = { date?: string; period: number; sectionId: string; teacherKey: string };

export async function assign(input: AssignInput, actorUserId?: string, now = new Date()) {
  const { day, rank, whyNot } = await build(input.date, now, actorUserId);
  const item = day.items.find((i) => i.period === input.period && i.sectionId === input.sectionId);
  if (!item) throw new NotFoundError("Class needing cover", `${input.sectionId} period ${input.period}`);
  if (item.cover?.teacherKey === input.teacherKey) return day;

  const teacher = (await publishedTimetable())?.config.teachers.find((t) => t.id === input.teacherKey);
  if (!teacher) throw new NotFoundError("Teacher", input.teacherKey);
  // Anyone marked in and free then may cover, not only the best few shown.
  if (!rank(item).some((c) => c.teacherId === teacher.id)) {
    const why = whyNot(item, teacher.id);
    throw new ConflictError(`${teacher.name} is not free to cover period ${item.period}${why ? ` (${why.toLowerCase()})` : ""}`);
  }

  // Taking the old cover back and giving the new one happen together or not at all. The
  // database allows one live cover per class and per cover teacher in a period, so two
  // people assigning at the same moment cannot both win.
  const old = item.cover ? await prisma.coverAssignment.findUniqueOrThrow({ where: { id: item.cover.id } }) : null;
  let row: CoverAssignment;
  try {
    row = await prisma.$transaction(async (tx) => {
      if (old && !(await markReleased(tx, old.id, "replaced"))) throw new ConflictError(STALE_COVER);
      return tx.coverAssignment.create({
        data: {
          date: day.date, period: item.period, sectionId: item.sectionId,
          absentKey: item.teacherKey, absentTeacherId: await teacherIdFor(item.teacherKey, item.teacherName, tx), absentName: item.teacherName,
          coverKey: teacher.id, coverTeacherId: await teacherIdFor(teacher.id, teacher.name, tx), coverName: teacher.name,
          assignedByUserId: actorUserId ?? null,
        },
      });
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new ConflictError(STALE_COVER);
    throw e;
  }
  if (old) await announceRelease(old, "replaced", actorUserId);
  await recordAudit({ action: "cover.assign", actorUserId, targetType: "cover", targetId: row.id, detail: { ...input, date: day.date } });
  const accounts = await accountsOf(teacher.id);
  await noteInThread(accounts,
    `Please cover ${item.sectionName}, period ${item.period}${item.start ? ` (${item.start})` : ""} on ${shortDate(day.date)} — ${item.subjectName} for ${item.teacherName}${item.roomName ? ` in ${item.roomName}` : ""}. It is yours unless you tell us you can’t take it.`,
    actorUserId, row.id);
  await notify(accounts, {
    kind: "cover.assigned",
    title: `Cover: ${item.sectionName}, period ${item.period}${item.start ? ` (${item.start})` : ""} on ${day.date}`,
    body: `${item.subjectName} for ${item.teacherName}${item.roomName ? ` in ${item.roomName}` : ""}. It is yours unless you tell the office you can’t take it.`,
    link: "myweek",
    subjectId: row.id,
  });
  return coverDay(day.date, now, actorUserId);
}

export async function takeBack(id: string, actorUserId?: string, now = new Date()) {
  const row = await prisma.coverAssignment.findUnique({ where: { id } });
  if (!row) throw new NotFoundError("Cover", id);
  if (!row.releasedAt) await release(row, "taken_back", actorUserId);
  return coverDay(row.date, now, actorUserId);
}

/** Release one live cover (used when the office lets a teacher off). */
export async function releaseCover(id: string, reason: ReleaseReason, actorUserId?: string) {
  const row = await prisma.coverAssignment.findUnique({ where: { id } });
  if (!row) throw new NotFoundError("Cover", id);
  if (!row.releasedAt) await release(row, reason, actorUserId);
}

/**
 * Called after attendance or leave changes: covers not yet begun go back when the
 * absent teacher is in after all, and are dropped when the cover teacher is now away.
 */
export async function releaseOnArrival(date: string, now = new Date(), actorUserId?: string) {
  await reconcile(await dayView(date, now), now, actorUserId);
}

/** The same, for every day of a leave from today on (a leave was approved, added or cancelled). */
export async function reconcileRange(fromDate: string, toDate: string, now = new Date(), actorUserId?: string) {
  const today = localDate(now);
  const d = new Date(`${fromDate < today ? today : fromDate}T00:00:00`);
  for (let i = 0; i < 62; i++, d.setDate(d.getDate() + 1)) {
    const day = localDate(d);
    if (day > toDate) break;
    if (await prisma.coverAssignment.count({ where: { date: day, releasedAt: null } })) await releaseOnArrival(day, now, actorUserId);
  }
}
