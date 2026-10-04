import type { Substitution } from "../../../domain/types";

// TODO(wiring): Backend substitution endpoints are intentionally manual / deferred.
export type BackendSubstitutionDTO = {
  id: string;
  date: string;
  cellKey: string;
  absentTeacherId: string;
  coverTeacherId: string | null;
  reason: string;
  status: Substitution["status"];
};

export type BackendSubstitutionCreateBody = {
  date: string;
  cellKey: string;
  absentTeacherId: string;
  coverTeacherId?: string | null;
  reason: string;
  status: Substitution["status"];
};

export type BackendSubstitutionUpdateBody = Partial<BackendSubstitutionCreateBody>;

export function toAppSubstitution(dto: BackendSubstitutionDTO): Substitution {
  return {
    id: dto.id,
    date: dto.date,
    cellKey: dto.cellKey,
    absentTeacherId: dto.absentTeacherId,
    coverTeacherId: dto.coverTeacherId ?? null,
    reason: dto.reason,
    status: dto.status,
  };
}

export function toCreateBody(input: Omit<Substitution, "id">): BackendSubstitutionCreateBody {
  return {
    date: input.date,
    cellKey: input.cellKey,
    absentTeacherId: input.absentTeacherId,
    coverTeacherId: input.coverTeacherId,
    reason: input.reason,
    status: input.status,
  };
}

export function toUpdateBody(patch: Partial<Substitution>): BackendSubstitutionUpdateBody {
  const body: BackendSubstitutionUpdateBody = {};
  if (patch.date !== undefined) body.date = patch.date;
  if (patch.cellKey !== undefined) body.cellKey = patch.cellKey;
  if (patch.absentTeacherId !== undefined) body.absentTeacherId = patch.absentTeacherId;
  if (patch.coverTeacherId !== undefined) body.coverTeacherId = patch.coverTeacherId;
  if (patch.reason !== undefined) body.reason = patch.reason;
  if (patch.status !== undefined) body.status = patch.status;
  return body;
}
