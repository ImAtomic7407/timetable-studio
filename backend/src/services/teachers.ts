import { prisma } from "../db/client.js";
import { NotFoundError, ValidationError, mapPrismaError } from "./errors.js";
import type { Designation, DayOfWeek, EmploymentType, SpecializationTier } from "@prisma/client";
import { getSubject } from "./subjects.js";
import { getStream } from "./streams.js";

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

export function listTeachers() {
  return prisma.teacher.findMany({ orderBy: { name: "asc" } });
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

export async function deleteTeacher(id: string) {
  await ensureTeacher(id);
  try {
    await prisma.teacher.delete({ where: { id } });
  } catch (e) {
    mapPrismaError(e);
  }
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
  const t = await prisma.teacher.findUnique({ where: { id }, select: { id: true } });
  if (!t) throw new NotFoundError("Teacher", id);
}
