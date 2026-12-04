import { prisma } from "../db/client.js";
import { ConflictError, NotFoundError, ValidationError, mapPrismaError } from "./errors.js";
import type { Designation, DayOfWeek, EmploymentType, Prisma, SpecializationTier } from "@prisma/client";
import { getSubject } from "./subjects.js";
import { getStream } from "./streams.js";
import { revokeForTeacher } from "./face.js";
import { revokeFaceLogin } from "./faceLoginCore.js";
import { recordAudit } from "./audit.js";
import { linkKey } from "./teacherKeys.js";

/**
 * Teacher management. The core row plus the three relations that actually make
 * a teacher usable to the solver later: which subjects they can teach and at
 * what tier, when they are unavailable, and which stream(s) they belong to.
 * These are the stable facts about a member of staff; none of them change when
 * a new year's timetable data arrives.
 */

export type TeacherCreate = {
  employeeCode: string;
  name: string;
  designation?: Designation;
  employmentType?: EmploymentType;
  maxPeriodsPerWeek?: number;
  maxClassesPerDay?: number;
  maxConsecutivePeriods?: number;
};
export type TeacherUpdate = Partial<TeacherCreate>;

/** Everything about a teacher, relations included — the detail view. */
export async function getTeacher(id: string) {
  const row = await prisma.teacher.findUnique({
    where: { id },
    include: {
      subjectSpecializations: { include: { subject: true } },
      availabilityBlocks: true,
      streamAssignments: { include: { stream: true } },
    },
  });
  if (!row) throw new NotFoundError("Teacher", id);
  return row;
}

/** The master list, each with the timetable ids that name them. */
export function listTeachers() {
  return prisma.teacher.findMany({ orderBy: { name: "asc" }, include: { keys: { select: { key: true } } } });
}

/**
 * Who takes a timetable's classes: point its id at this teacher (a stand-in
 * like "English Dept" is now a real person on the list).
 */
export async function linkTimetableId(teacherId: string, key: string, actorUserId?: string) {
  const before = await prisma.teacherKey.findUnique({ where: { key }, select: { teacherId: true } });
  await linkKey(key, teacherId);
  await recordAudit({ action: "teacher.link", actorUserId, targetType: "teacher", targetId: teacherId, detail: { key, from: before?.teacherId ?? null } });
  return getTeacher(teacherId);
}

function assertLimits(t: Pick<TeacherCreate, "maxPeriodsPerWeek" | "maxClassesPerDay" | "maxConsecutivePeriods">) {
  if (t.maxPeriodsPerWeek !== undefined && t.maxPeriodsPerWeek < 1)
    throw new ValidationError("maxPeriodsPerWeek must be at least 1");
  if (t.maxClassesPerDay !== undefined && t.maxClassesPerDay < 1)
    throw new ValidationError("maxClassesPerDay must be at least 1");
  if (t.maxConsecutivePeriods !== undefined && t.maxConsecutivePeriods < 1)
    throw new ValidationError("maxConsecutivePeriods must be at least 1");
}

export async function createTeacher(input: TeacherCreate) {
  assertLimits(input);
  try {
    return await prisma.teacher.create({
      data: {
        employeeCode: input.employeeCode,
        name: input.name,
        designation: input.designation ?? "FACULTY",
        employmentType: input.employmentType ?? "FULL_TIME",
        maxPeriodsPerWeek: input.maxPeriodsPerWeek ?? 24,
        maxClassesPerDay: input.maxClassesPerDay ?? 5,
        maxConsecutivePeriods: input.maxConsecutivePeriods ?? 3,
      },
    });
  } catch (e) {
    mapPrismaError(e);
  }
}

export async function updateTeacher(id: string, patch: TeacherUpdate) {
  await ensureTeacher(id);
  assertLimits(patch);
  try {
    return await prisma.teacher.update({ where: { id }, data: patch });
  } catch (e) {
    mapPrismaError(e);
  }
}

/**
 * Delete a teacher added by mistake. Only one with no history can go: once a
 * teacher has been marked in, been on leave, covered a class, given face
 * consent, has an account or is named by a timetable, they are marked as left
 * or merged instead, so the records keep pointing at a real person.
 */
export async function deleteTeacher(id: string, actorUserId?: string) {
  const teacher = await ensureTeacher(id);
  const history = await historyOf(id);
  const kept = Object.entries(history).filter(([, n]) => n > 0).map(([what]) => what);
  if (kept.length) {
    throw new ConflictError(
      `${teacher.name} has ${kept.join(", ")} on record, so they cannot be deleted. Mark them as left, or merge them into the right teacher.`,
    );
  }
  try {
    await prisma.$transaction(async (tx) => {
      await tx.teacherSubjectSpecialization.deleteMany({ where: { teacherId: id } });
      await tx.teacherAvailability.deleteMany({ where: { teacherId: id } });
      await tx.teacherStreamAssignment.deleteMany({ where: { teacherId: id } });
      await tx.teacher.delete({ where: { id } });
    });
  } catch (e) {
    mapPrismaError(e);
  }
  await recordAudit({ action: "teacher.delete", actorUserId, targetType: "teacher", targetId: id, detail: { name: teacher.name, code: teacher.employeeCode } });
}

/** What the records hold for a teacher, by kind; any of it keeps the row. */
async function historyOf(id: string): Promise<Record<string, number>> {
  const keys = (await prisma.teacherKey.findMany({ where: { teacherId: id }, select: { key: true } })).map((k) => k.key);
  const [attendance, leave, coverAbsent, coverTaken, face, sightings, account, merged, timetables] = await Promise.all([
    prisma.attendanceMark.count({ where: { teacherId: id } }),
    prisma.leaveRequest.count({ where: { teacherId: id } }),
    prisma.coverAssignment.count({ where: { absentTeacherId: id } }),
    prisma.coverAssignment.count({ where: { coverTeacherId: id } }),
    prisma.faceConsent.count({ where: { teacherId: id } }),
    prisma.faceSighting.count({ where: { teacherId: id } }),
    prisma.teacherAccount.count({ where: { teacherId: id } }),
    prisma.teacher.count({ where: { mergedIntoId: id } }),
    keys.length ? timetablesNaming(keys) : Promise.resolve(0),
  ]);
  return {
    "attendance marks": attendance,
    leave,
    covers: coverAbsent + coverTaken,
    "a face registration": face,
    "face sightings": sightings,
    "a sign-in account": account,
    "teachers merged into them": merged,
    "timetables naming them": timetables,
  };
}

/** How many saved timetables list any of these timetable ids among their teachers. */
async function timetablesNaming(keys: string[]): Promise<number> {
  const rows = await prisma.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS n FROM "Timetable" t
    WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(t.config->'teachers') e WHERE e->>'id' = ANY(${keys}))`;
  return Number(rows[0]?.n ?? 0);
}

/**
 * A teacher leaves: they stay on the list with the date and reason, their
 * account is switched off and signed out, and their face is taken off the
 * kiosks and the sign-in screen. Everything they did stays on record.
 */
export async function markTeacherLeft(id: string, input: { leftOn: string; reason?: string | null }, actorUserId?: string) {
  const teacher = await ensureTeacher(id);
  if (teacher.status === "LEFT") throw new ConflictError(`${teacher.name} is already marked as left.`);
  const leftOn = dayOf(input.leftOn);
  const result = await prisma.$transaction(async (tx) => {
    await tx.teacher.update({ where: { id }, data: { status: "LEFT", leftOn, leftReason: input.reason?.trim() || null } });
    const faces = await revokeForTeacher(id, "left", tx);
    const account = await switchOffAccount(id, "left", tx);
    return { faces, account };
  });
  await recordAudit({
    action: "teacher.left",
    actorUserId,
    targetType: "teacher",
    targetId: id,
    detail: { name: teacher.name, leftOn: input.leftOn, reason: input.reason ?? null, accountOff: !!result.account, faces: result.faces },
  });
  return { ...(await getTeacher(id)), accountSwitchedOff: !!result.account, facesRemoved: result.faces };
}

/** A teacher marked as left by mistake, or who returns. Their account is switched back on; a face must be registered again. */
export async function markTeacherBack(id: string, actorUserId?: string) {
  const teacher = await ensureTeacher(id);
  if (teacher.status !== "LEFT") throw new ConflictError(`${teacher.name} has not left.`);
  if (teacher.mergedIntoId) {
    const into = await prisma.teacher.findUnique({ where: { id: teacher.mergedIntoId }, select: { name: true } });
    throw new ConflictError(`${teacher.name} was merged into ${into?.name ?? "another teacher"}, so they cannot come back as a separate teacher.`);
  }
  const account = await prisma.$transaction(async (tx) => {
    await tx.teacher.update({ where: { id }, data: { status: "CURRENT", leftOn: null, leftReason: null } });
    const user = (await tx.teacherAccount.findUnique({ where: { teacherId: id }, select: { user: { select: { id: true, isActive: true } } } }))?.user;
    if (user && !user.isActive) await tx.user.update({ where: { id: user.id }, data: { isActive: true } });
    return user;
  });
  await recordAudit({ action: "teacher.back", actorUserId, targetType: "teacher", targetId: id, detail: { name: teacher.name, accountOn: !!account } });
  return getTeacher(id);
}

export type MergeReport = {
  into: { id: string; name: string };
  moved: Record<string, number>;
  /** Days the target already had a mark for; the duplicate's marks for them stay with the duplicate. */
  keptOnDuplicate: { attendanceDays: string[] };
  account: "moved" | "switched off" | "none";
  facesRemoved: number;
};

/**
 * Two rows turned out to be one person. Everything the duplicate holds moves to
 * the teacher it is merged into, and the duplicate stays behind as "left",
 * pointing at them, because its face consent and registrations are sealed to
 * it and cannot be moved.
 *
 * Where both have a row for the same thing, the target's wins: a set-up row
 * (subject, stream, unavailable time) of the duplicate is dropped as a copy; an
 * attendance mark for a day the target was marked too stays with the
 * duplicate so nothing is lost. The report says which.
 */
export async function mergeTeacher(id: string, intoId: string, actorUserId?: string): Promise<MergeReport> {
  if (id === intoId) throw new ValidationError("A teacher cannot be merged into themselves.");
  const from = await ensureTeacher(id);
  const into = await ensureTeacher(intoId);
  if (from.mergedIntoId) throw new ConflictError(`${from.name} is already merged.`);
  if (into.status === "LEFT") throw new ConflictError(`${into.name} has left. Merge into a current teacher.`);

  const report = await prisma.$transaction(async (tx) => {
    const moved: Record<string, number> = {};

    // Attendance: days the target has a mark of its own stay with the duplicate.
    const theirDays = (await tx.attendanceMark.findMany({ where: { teacherId: intoId }, select: { date: true } })).map((m) => m.date);
    const clash = await tx.attendanceMark.findMany({ where: { teacherId: id, date: { in: theirDays } }, select: { date: true }, orderBy: { date: "asc" } });
    moved.attendance = (await tx.attendanceMark.updateMany({ where: { teacherId: id, date: { notIn: theirDays } }, data: { teacherId: intoId } })).count;

    moved.leave = (await tx.leaveRequest.updateMany({ where: { teacherId: id }, data: { teacherId: intoId } })).count;
    moved.coversAbsent = (await tx.coverAssignment.updateMany({ where: { absentTeacherId: id }, data: { absentTeacherId: intoId } })).count;
    moved.coversTaken = (await tx.coverAssignment.updateMany({ where: { coverTeacherId: id }, data: { coverTeacherId: intoId } })).count;
    moved.timetableIds = (await tx.teacherKey.updateMany({ where: { teacherId: id }, data: { teacherId: intoId } })).count;

    // Set-up rows: the target's own copy wins.
    const subjects = (await tx.teacherSubjectSpecialization.findMany({ where: { teacherId: intoId }, select: { subjectId: true } })).map((r) => r.subjectId);
    moved.subjects = (await tx.teacherSubjectSpecialization.updateMany({ where: { teacherId: id, subjectId: { notIn: subjects } }, data: { teacherId: intoId } })).count;
    await tx.teacherSubjectSpecialization.deleteMany({ where: { teacherId: id } });

    const streams = (await tx.teacherStreamAssignment.findMany({ where: { teacherId: intoId }, select: { streamId: true } })).map((r) => r.streamId);
    moved.streams = (await tx.teacherStreamAssignment.updateMany({ where: { teacherId: id, streamId: { notIn: streams } }, data: { teacherId: intoId, isPrimary: false } })).count;
    await tx.teacherStreamAssignment.deleteMany({ where: { teacherId: id } });

    const blocked = new Set(
      (await tx.teacherAvailability.findMany({ where: { teacherId: intoId }, select: { dayOfWeek: true, periodNumber: true } })).map((b) => `${b.dayOfWeek}|${b.periodNumber ?? ""}`),
    );
    moved.unavailableTimes = 0;
    for (const b of await tx.teacherAvailability.findMany({ where: { teacherId: id } })) {
      if (blocked.has(`${b.dayOfWeek}|${b.periodNumber ?? ""}`)) {
        await tx.teacherAvailability.delete({ where: { id: b.id } });
      } else {
        await tx.teacherAvailability.update({ where: { id: b.id }, data: { teacherId: intoId } });
        moved.unavailableTimes++;
      }
    }

    // The sign-in account follows the person when the target has none.
    const theirs = await tx.teacherAccount.findUnique({ where: { teacherId: intoId }, select: { userId: true } });
    const mine = await tx.teacherAccount.findUnique({ where: { teacherId: id }, select: { userId: true } });
    let account: MergeReport["account"] = "none";
    if (mine && !theirs) {
      await tx.teacherAccount.update({ where: { userId: mine.userId }, data: { teacherId: intoId } });
      account = "moved";
    } else if (mine) {
      await switchOffAccount(id, "merged", tx);
      account = "switched off";
    }

    const facesRemoved = await revokeForTeacher(id, "left", tx);
    await tx.teacher.update({
      where: { id },
      data: { status: "LEFT", leftOn: from.leftOn ?? dayOf(new Date().toISOString().slice(0, 10)), leftReason: `Merged into ${into.name}`, mergedIntoId: intoId },
    });

    return {
      into: { id: intoId, name: into.name },
      moved,
      keptOnDuplicate: { attendanceDays: clash.map((m) => String(m.date)) },
      account,
      facesRemoved,
    };
  });
  await recordAudit({
    action: "teacher.merge",
    actorUserId,
    targetType: "teacher",
    targetId: id,
    detail: { from: from.name, into: into.name, intoId, ...report.moved, kept: report.keptOnDuplicate, account: report.account },
  });
  return report;
}

/** Switch off a teacher's account and end its sessions and face sign-in, inside the caller's transaction. */
async function switchOffAccount(teacherId: string, why: string, tx: Prisma.TransactionClient) {
  const user = (await tx.teacherAccount.findUnique({ where: { teacherId }, select: { user: { select: { id: true, isActive: true } } } }))?.user;
  if (!user) return null;
  if (user.isActive) await tx.user.update({ where: { id: user.id }, data: { isActive: false } });
  await tx.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
  await revokeFaceLogin(user.id, why, tx);
  return user;
}

function dayOf(iso: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || Number.isNaN(Date.parse(`${iso}T00:00:00Z`))) {
    throw new ValidationError("Give the date as YYYY-MM-DD");
  }
  return new Date(`${iso}T00:00:00Z`);
}

// --- relations ---------------------------------------------------------------

/** Mark a teacher able to teach a subject at PRIMARY (expertise) or SECONDARY (fallback). */
export async function setSpecialization(teacherId: string, subjectId: string, tier: SpecializationTier) {
  await ensureTeacher(teacherId);
  await getSubject(subjectId); // 404 if the subject doesn't exist
  try {
    return await prisma.teacherSubjectSpecialization.upsert({
      where: { teacherId_subjectId: { teacherId, subjectId } },
      create: { teacherId, subjectId, tier },
      update: { tier },
    });
  } catch (e) {
    mapPrismaError(e);
  }
}

export async function removeSpecialization(teacherId: string, subjectId: string) {
  try {
    await prisma.teacherSubjectSpecialization.delete({
      where: { teacherId_subjectId: { teacherId, subjectId } },
    });
  } catch (e) {
    mapPrismaError(e);
  }
}

/**
 * Block a teacher from a (day, period). A null periodNumber blocks the whole
 * day. Returns the created block.
 */
export async function addAvailabilityBlock(
  teacherId: string,
  block: { dayOfWeek: DayOfWeek; periodNumber?: number | null; reason?: string | null },
) {
  await ensureTeacher(teacherId);
  if (block.periodNumber !== undefined && block.periodNumber !== null && block.periodNumber < 1)
    throw new ValidationError("periodNumber must be at least 1, or null for a whole-day block");
  try {
    return await prisma.teacherAvailability.create({
      data: {
        teacherId,
        dayOfWeek: block.dayOfWeek,
        periodNumber: block.periodNumber ?? null,
        reason: block.reason ?? null,
      },
    });
  } catch (e) {
    mapPrismaError(e);
  }
}

export async function removeAvailabilityBlock(id: string) {
  try {
    await prisma.teacherAvailability.delete({ where: { id } });
  } catch (e) {
    mapPrismaError(e);
  }
}

/** Attach a teacher to a stream (their home stream when isPrimary). */
export async function assignStream(teacherId: string, streamId: string, isPrimary = true) {
  await ensureTeacher(teacherId);
  await getStream(streamId);
  try {
    return await prisma.teacherStreamAssignment.upsert({
      where: { teacherId_streamId: { teacherId, streamId } },
      create: { teacherId, streamId, isPrimary },
      update: { isPrimary },
    });
  } catch (e) {
    mapPrismaError(e);
  }
}

export async function unassignStream(teacherId: string, streamId: string) {
  try {
    await prisma.teacherStreamAssignment.delete({
      where: { teacherId_streamId: { teacherId, streamId } },
    });
  } catch (e) {
    mapPrismaError(e);
  }
}

async function ensureTeacher(id: string) {
  const t = await prisma.teacher.findUnique({ where: { id } });
  if (!t) throw new NotFoundError("Teacher", id);
  return t;
}
