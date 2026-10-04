import { adapter } from "../../adapter";
import { uid } from "../../adapter/mockAdapter";
import type { Room } from "../../../domain/types";
import type { RoomPort } from "./roomPort";

export class MockRoomPort implements RoomPort {
  async list(): Promise<Room[]> {
    const snap = await adapter.load();
    return snap.rooms;
  }

  async create(input: Omit<Room, "id">): Promise<Room> {
    const newRoom: Room = {
      ...input,
      id: uid("rm"),
    };
    const snap = await adapter.load();
    await adapter.save({ rooms: [...snap.rooms, newRoom] });
    return newRoom;
  }

  async update(id: string, patch: Partial<Room>): Promise<Room> {
    const snap = await adapter.load();
    const existing = snap.rooms.find((r) => r.id === id);
    if (!existing) throw new Error(`Room with id ${id} not found`);
    const updated: Room = { ...existing, ...patch };
    await adapter.save({
      rooms: snap.rooms.map((r) => (r.id === id ? updated : r)),
    });
    return updated;
  }

  async remove(id: string): Promise<void> {
    const snap = await adapter.load();
    await adapter.save({
      rooms: snap.rooms.filter((r) => r.id !== id),
    });
  }
}

export const mockRoomPort = new MockRoomPort();
