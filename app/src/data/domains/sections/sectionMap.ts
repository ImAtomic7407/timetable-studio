import type { Section } from "../../../domain/types";

export type BackendSectionDTO = {
  id: string;
  streamId: string;
  yearNumber: number;
  label: string;
  freePeriodsPerWeek?: number;
  createdAt?: string;
  updatedAt?: string;
};

export type BackendSectionCreateBody = {
  streamId: string;
  yearNumber: number;
  label: string;
  freePeriodsPerWeek?: number;
};

export type BackendSectionUpdateBody = Partial<Omit<BackendSectionCreateBody, "streamId">>;

export function toAppSection(dto: BackendSectionDTO): Section {
  const labelName = `${dto.streamId}-${dto.yearNumber}-${dto.label}`;
  return {
    id: dto.id,
    name: labelName,
    program: dto.streamId,
    year: dto.yearNumber,
    section: dto.label,
  };
}

export function toCreateBody(input: Omit<Section, "id">): BackendSectionCreateBody {
  return {
    streamId: input.program,
    yearNumber: input.year,
    label: input.section,
  };
}

export function toUpdateBody(patch: Partial<Section>): BackendSectionUpdateBody {
  const body: BackendSectionUpdateBody = {};
  if (patch.year !== undefined) body.yearNumber = patch.year;
  if (patch.section !== undefined) body.label = patch.section;
  return body;
}
