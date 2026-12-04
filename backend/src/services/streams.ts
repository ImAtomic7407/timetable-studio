import { prisma } from "../db/client.js";
import { ConflictError, NotFoundError, ValidationError, mapPrismaError } from "./errors.js";

/**
 * Streams — the degree programmes (BCA, BBA, ...). The most stable table in the
 * system: adding a year's data never changes a stream, so this CRUD is safe to
 * build now and unlikely to move.
 */

export type StreamCreate = {
  code: string;
  name: string;
  durationYears?: number;
};
export type StreamUpdate = Partial<StreamCreate>;

export function listStreams() {
  return prisma.stream.findMany({ orderBy: { code: "asc" } });
}

export async function getStream(id: string) {
  const row = await prisma.stream.findUnique({ where: { id } });
  if (!row) throw new NotFoundError("Stream", id);
  return row;
}

export async function createStream(input: StreamCreate) {
  try {
    return await prisma.stream.create({
      data: { code: input.code, name: input.name, durationYears: input.durationYears ?? 3 },
    });
  } catch (e) {
    mapPrismaError(e);
  }
}

export async function updateStream(id: string, patch: StreamUpdate) {
  const current = await getStream(id);
  if (patch.code !== undefined && patch.code !== current.code) {
    // Roll numbers carry the stream's code (26BCA235) and the catalogue is found by it.
    if (!/^[A-Z]{2,6}$/.test(patch.code)) throw new ValidationError("A stream code is 2 to 6 capital letters, like BCA");
    if (await prisma.student.count({ where: { section: { streamId: id } } })) {
      throw new ConflictError("Students are in this stream, so its code cannot change");
    }
  }
  try {
    return await prisma.stream.update({ where: { id }, data: patch });
  } catch (e) {
    mapPrismaError(e);
  }
}

export async function deleteStream(id: string) {
  await getStream(id);
  try {
    await prisma.stream.delete({ where: { id } });
  } catch (e) {
    mapPrismaError(e);
  }
}
