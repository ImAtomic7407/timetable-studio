import { prisma } from "../db/client.js";
import { NotFoundError, mapPrismaError } from "./errors.js";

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
  await getStream(id);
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
