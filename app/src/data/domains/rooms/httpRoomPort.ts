import { apiRequest } from "../../api/apiClient";
import type { Room } from "../../../domain/types";
import type { RoomPort } from "./roomPort";
import {
  toAppRoom,
  toCreateBody,
  toUpdateBody,
  type BackendRoomDTO,
} from "./roomMap";

export class HttpRoomPort implements RoomPort {
  async list(): Promise<Room[]> {
    const dtos = await apiRequest<BackendRoomDTO[]>("/api/rooms");
    return dtos.map(toAppRoom);
  }

  async create(input: Omit<Room, "id">): Promise<Room> {
    const body = toCreateBody(input);
    const dto = await apiRequest<BackendRoomDTO>("/api/rooms", {
      method: "POST",
      body: JSON.stringify(body),
    });
    return toAppRoom(dto);
  }

  async update(id: string, patch: Partial<Room>): Promise<Room> {
    const body = toUpdateBody(patch);
    const dto = await apiRequest<BackendRoomDTO>(`/api/rooms/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
    return toAppRoom(dto);
  }

  async remove(id: string): Promise<void> {
    await apiRequest<void>(`/api/rooms/${id}`, {
      method: "DELETE",
    });
  }
}

export const httpRoomPort = new HttpRoomPort();
