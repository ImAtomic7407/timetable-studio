import type { Room } from "../../../domain/types";

export interface RoomPort {
  list(): Promise<Room[]>;
  create(input: Omit<Room, "id">): Promise<Room>;
  update(id: string, patch: Partial<Room>): Promise<Room>;
  remove(id: string): Promise<void>;
}
