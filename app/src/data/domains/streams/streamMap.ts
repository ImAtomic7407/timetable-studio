import type { Stream } from "../../../domain/types";

export type BackendStreamDTO = {
  id: string;
  code: string;
  name: string;
  durationYears: number;
};

export type BackendStreamCreateBody = {
  code: string;
  name: string;
  durationYears?: number;
};

export type BackendStreamUpdateBody = Partial<BackendStreamCreateBody>;

export function toAppStream(dto: BackendStreamDTO): Stream {
  // TODO(wiring): managerUserId, periodsPerDay, daysPerWeek, note are not stored on backend stream row.
  return {
    id: dto.id,
    name: dto.name,
    code: dto.code,
    managerUserId: null,
    periodsPerDay: 5,
    daysPerWeek: 6,
    note: "",
  };
}

export function toCreateBody(input: Omit<Stream, "id">): BackendStreamCreateBody {
  // TODO(wiring): managerUserId, periodsPerDay, daysPerWeek, note are not stored on backend stream row.
  return {
    code: input.code,
    name: input.name,
    durationYears: 3,
  };
}

export function toUpdateBody(patch: Partial<Stream>): BackendStreamUpdateBody {
  // TODO(wiring): managerUserId, periodsPerDay, daysPerWeek, note are not stored on backend stream row.
  const body: BackendStreamUpdateBody = {};
  if (patch.code !== undefined) body.code = patch.code;
  if (patch.name !== undefined) body.name = patch.name;
  return body;
}
