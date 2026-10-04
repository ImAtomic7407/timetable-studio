import type { Room } from "../../../domain/types";

export type BackendRoomDTO = {
  id: string;
  name: string;
  type: "CLASSROOM" | "COMPUTER_LAB" | "SCIENCE_LAB" | "SEMINAR_HALL";
  capacity: number | null;
};

export type BackendRoomCreateBody = {
  name: string;
  type: "CLASSROOM" | "COMPUTER_LAB" | "SCIENCE_LAB" | "SEMINAR_HALL";
  capacity?: number | null;
};

export type BackendRoomUpdateBody = Partial<BackendRoomCreateBody>;

export function toAppRoom(dto: BackendRoomDTO): Room {
  let kind: Room["kind"] = "room";
  if (dto.type === "COMPUTER_LAB" || dto.type === "SCIENCE_LAB") {
    kind = "lab";
  } else if (dto.type === "SEMINAR_HALL") {
    kind = "hall";
  }

  const defaultCap = kind === "hall" ? 220 : kind === "lab" ? 40 : 60;

  // TODO(wiring): shared boolean not stored on backend room.
  return {
    id: dto.id,
    name: dto.name,
    kind,
    capacity: dto.capacity ?? defaultCap,
    shared: false,
  };
}

export function toCreateBody(input: Omit<Room, "id">): BackendRoomCreateBody {
  // TODO(wiring): shared boolean not stored on backend room.
  let type: BackendRoomCreateBody["type"] = "CLASSROOM";
  if (input.kind === "lab") type = "COMPUTER_LAB";
  else if (input.kind === "hall") type = "SEMINAR_HALL";

  return {
    name: input.name,
    type,
    capacity: input.capacity,
  };
}

export function toUpdateBody(patch: Partial<Room>): BackendRoomUpdateBody {
  // TODO(wiring): shared boolean not stored on backend room.
  const body: BackendRoomUpdateBody = {};
  if (patch.name !== undefined) body.name = patch.name;
  if (patch.capacity !== undefined) body.capacity = patch.capacity;
  if (patch.kind !== undefined) {
    if (patch.kind === "lab") body.type = "COMPUTER_LAB";
    else if (patch.kind === "hall") body.type = "SEMINAR_HALL";
    else body.type = "CLASSROOM";
  }
  return body;
}
