import { prisma } from "../db/client.js";
import { NotFoundError, ValidationError, mapPrismaError } from "./errors.js";
import { getStream } from "./streams.js";

/**
 * Sections — one physical class of students (BCA / year 2 / "A"). This is the
 * "batch management" surface. A section belongs to a stream and a year, and its
 * year must fall inside that stream's duration — a rule the schema states in a
 * comment but cannot enforce, so it lives here.
 */

export type SectionCreate = {
  streamId: string;
  yearNumber: number;
  label: string;
  freePeriodsPerWeek?: number;
};
export type SectionUpdate = Partial<Omit<SectionCreate, "streamId">>;

export function listSections(filter?: { streamId?: string; yearNumber?: number }) {
  return prisma.section.findMany({
    where: { streamId: filter?.streamId, yearNumber: filter?.yearNumber },
    orderBy: [{ streamId: "asc" }, { yearNumber: "asc" }, { label: "asc" }],
  });
}

export async function getSection(id: string) {
  const row = await prisma.section.findUnique({ where: { id } });
  if (!row) throw new NotFoundError("Section", id);
  return row;
}

async function assertYearInStream(streamId: string, year: number) {
  const stream = await getStream(streamId);
  if (year < 1 || year > stream.durationYears)
    throw new ValidationError(`yearNumber must be between 1 and ${stream.durationYears} for stream ${stream.code}`);
}

export async function createSection(input: SectionCreate) {
  await assertYearInStream(input.streamId, input.yearNumber);
  if (input.freePeriodsPerWeek !== undefined && input.freePeriodsPerWeek < 0)
    throw new ValidationError("freePeriodsPerWeek cannot be negative");
  try {
    return await prisma.section.create({
      data: {
        streamId: input.streamId,
        yearNumber: input.yearNumber,
        label: input.label,
        freePeriodsPerWeek: input.freePeriodsPerWeek ?? 3,
      },
    });
  } catch (e) {
    mapPrismaError(e);
  }
}

export async function updateSection(id: string, patch: SectionUpdate) {
  const current = await getSection(id);
  if (patch.yearNumber !== undefined) await assertYearInStream(current.streamId, patch.yearNumber);
  if (patch.freePeriodsPerWeek !== undefined && patch.freePeriodsPerWeek < 0)
    throw new ValidationError("freePeriodsPerWeek cannot be negative");
  try {
    return await prisma.section.update({ where: { id }, data: patch });
  } catch (e) {
    mapPrismaError(e);
  }
}

export async function deleteSection(id: string) {
  await getSection(id);
  try {
    await prisma.section.delete({ where: { id } });
  } catch (e) {
    mapPrismaError(e);
  }
}
