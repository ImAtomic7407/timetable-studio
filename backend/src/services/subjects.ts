import { prisma } from "../db/client.js";
import { NotFoundError, ValidationError, mapPrismaError } from "./errors.js";
import type { RoomType, SubjectKind } from "@prisma/client";
import { getStream } from "./streams.js";

/**
 * Subjects — scoped per (stream, year), never a shared catalog (project
 * decision: "Discrete Maths for BCA Y2" is its own row). The interesting part
 * is the shape validation the database cannot express: a THEORY subject must
 * carry theory periods and no lab periods, a LAB the reverse, a COMBINED both.
 */

export type SubjectCreate = {
  streamId: string;
  year: number;
  code: string;
  name: string;
  kind: SubjectKind;
  theoryPeriodsPerWeek?: number;
  labPeriodsPerWeek?: number;
  semesterTotalPeriods?: number | null;
  requiredLabRoomType?: RoomType | null;
  notes?: string | null;
};
export type SubjectUpdate = Partial<Omit<SubjectCreate, "streamId">>;

/** Enforce the kind/period-count coherence Prisma can't. */
function assertShape(kind: SubjectKind, theory: number, lab: number, labRoom: RoomType | null | undefined) {
  if (kind === "THEORY") {
    if (theory <= 0) throw new ValidationError("A THEORY subject needs at least one theory period per week");
    if (lab !== 0) throw new ValidationError("A THEORY subject cannot have lab periods");
    if (labRoom) throw new ValidationError("A THEORY subject cannot require a lab room type");
  } else if (kind === "LAB") {
    if (lab <= 0) throw new ValidationError("A LAB subject needs at least one lab period per week");
    if (theory !== 0) throw new ValidationError("A LAB subject cannot have theory periods");
  } else if (kind === "COMBINED") {
    if (theory <= 0 || lab <= 0)
      throw new ValidationError("A COMBINED subject needs both theory and lab periods per week");
  }
}

export function listSubjects(filter?: { streamId?: string; year?: number }) {
  return prisma.subject.findMany({
    where: { streamId: filter?.streamId, year: filter?.year },
    orderBy: [{ streamId: "asc" }, { year: "asc" }, { code: "asc" }],
  });
}

export async function getSubject(id: string) {
  const row = await prisma.subject.findUnique({ where: { id } });
  if (!row) throw new NotFoundError("Subject", id);
  return row;
}

export async function createSubject(input: SubjectCreate) {
  const stream = await getStream(input.streamId);
  if (input.year < 1 || input.year > stream.durationYears)
    throw new ValidationError(`year must be between 1 and ${stream.durationYears} for stream ${stream.code}`);

  const theory = input.theoryPeriodsPerWeek ?? 0;
  const lab = input.labPeriodsPerWeek ?? 0;
  assertShape(input.kind, theory, lab, input.requiredLabRoomType);

  try {
    return await prisma.subject.create({
      data: {
        streamId: input.streamId,
        year: input.year,
        code: input.code,
        name: input.name,
        kind: input.kind,
        theoryPeriodsPerWeek: theory,
        labPeriodsPerWeek: lab,
        semesterTotalPeriods: input.semesterTotalPeriods ?? null,
        requiredLabRoomType: input.requiredLabRoomType ?? null,
        notes: input.notes ?? null,
      },
    });
  } catch (e) {
    mapPrismaError(e);
  }
}

export async function updateSubject(id: string, patch: SubjectUpdate) {
  const current = await getSubject(id);

  if (patch.year !== undefined) {
    const stream = await getStream(current.streamId);
    if (patch.year < 1 || patch.year > stream.durationYears)
      throw new ValidationError(`year must be between 1 and ${stream.durationYears} for stream ${stream.code}`);
  }

  // Re-validate the resulting shape against the merged values.
  const kind = patch.kind ?? current.kind;
  const theory = patch.theoryPeriodsPerWeek ?? current.theoryPeriodsPerWeek;
  const lab = patch.labPeriodsPerWeek ?? current.labPeriodsPerWeek;
  const labRoom = patch.requiredLabRoomType !== undefined ? patch.requiredLabRoomType : current.requiredLabRoomType;
  assertShape(kind, theory, lab, labRoom);

  try {
    return await prisma.subject.update({ where: { id }, data: patch });
  } catch (e) {
    mapPrismaError(e);
  }
}

export async function deleteSubject(id: string) {
  await getSubject(id);
  try {
    await prisma.subject.delete({ where: { id } });
  } catch (e) {
    mapPrismaError(e);
  }
}
