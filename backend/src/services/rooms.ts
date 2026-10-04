import { prisma } from "../db/client.js";
import { NotFoundError, mapPrismaError } from "./errors.js";
import type { RoomType } from "@prisma/client";

/** Rooms — classrooms and labs. Plain reference data; stable. */

export type RoomCreate = {
  name: string;
  type: RoomType;
  capacity?: number | null;
};
export type RoomUpdate = Partial<RoomCreate>;

export function listRooms(filter?: { type?: RoomType }) {
  return prisma.room.findMany({
    where: filter?.type ? { type: filter.type } : undefined,
    orderBy: { name: "asc" },
  });
}

export async function getRoom(id: string) {
  const row = await prisma.room.findUnique({ where: { id } });
  if (!row) throw new NotFoundError("Room", id);
  return row;
}

export async function createRoom(input: RoomCreate) {
  try {
    return await prisma.room.create({
      data: { name: input.name, type: input.type, capacity: input.capacity ?? null },
    });
  } catch (e) {
    mapPrismaError(e);
  }
}

export async function updateRoom(id: string, patch: RoomUpdate) {
  await getRoom(id);
  try {
    return await prisma.room.update({ where: { id }, data: patch });
  } catch (e) {
    mapPrismaError(e);
  }
}

export async function deleteRoom(id: string) {
  await getRoom(id);
  try {
    await prisma.room.delete({ where: { id } });
  } catch (e) {
    mapPrismaError(e);
  }
}
