import type { Subject } from "../../../domain/types";

export type BackendSubjectDTO = {
  id: string;
  streamId: string;
  year: number;
  code: string;
  name: string;
  kind: "THEORY" | "LAB" | "COMBINED";
  theoryPeriodsPerWeek: number;
  labPeriodsPerWeek: number;
  semesterTotalPeriods: number | null;
  requiredLabRoomType: string | null;
  notes: string | null;
};

export type BackendSubjectCreateBody = {
  streamId: string;
  year: number;
  code: string;
  name: string;
  kind: "THEORY" | "LAB" | "COMBINED";
  theoryPeriodsPerWeek?: number;
  labPeriodsPerWeek?: number;
  semesterTotalPeriods?: number | null;
  requiredLabRoomType?: string | null;
  notes?: string | null;
};

export type BackendSubjectUpdateBody = Partial<Omit<BackendSubjectCreateBody, "streamId">>;

export function toAppSubject(dto: BackendSubjectDTO): Subject {
  let kind: Subject["kind"] = "theory";
  if (dto.kind === "LAB") kind = "lab";
  else kind = "theory";

  const weeklyCount = dto.kind === "LAB" ? dto.labPeriodsPerWeek : (dto.theoryPeriodsPerWeek || (dto.theoryPeriodsPerWeek + dto.labPeriodsPerWeek));

  // TODO(wiring): programs array on app subject maps to streamId on backend.
  // TODO(wiring): eligibleTeacherIds live in TeacherSubjectSpecialization table.
  return {
    id: dto.id,
    name: dto.name,
    code: dto.code,
    kind,
    programs: [dto.streamId],
    weeklyCount: weeklyCount || 4,
    eligibleTeacherIds: [],
  };
}

export function toCreateBody(input: Omit<Subject, "id">, fallbackStreamId = "st_bca"): BackendSubjectCreateBody {
  // TODO(wiring): programs array on app subject maps to streamId on backend.
  // TODO(wiring): eligibleTeacherIds live in TeacherSubjectSpecialization table.
  const isLab = input.kind === "lab";
  const streamId = input.programs?.[0] || fallbackStreamId;

  return {
    streamId,
    year: 1,
    code: input.code || input.name.slice(0, 6).toUpperCase(),
    name: input.name,
    kind: isLab ? "LAB" : "THEORY",
    theoryPeriodsPerWeek: isLab ? 0 : input.weeklyCount,
    labPeriodsPerWeek: isLab ? input.weeklyCount : 0,
  };
}

export function toUpdateBody(patch: Partial<Subject>): BackendSubjectUpdateBody {
  // TODO(wiring): programs array on app subject maps to streamId on backend.
  // TODO(wiring): eligibleTeacherIds live in TeacherSubjectSpecialization table.
  const body: BackendSubjectUpdateBody = {};
  if (patch.name !== undefined) body.name = patch.name;
  if (patch.code !== undefined) body.code = patch.code;
  if (patch.kind !== undefined || patch.weeklyCount !== undefined) {
    const isLab = patch.kind === "lab";
    if (patch.kind !== undefined) body.kind = isLab ? "LAB" : "THEORY";
    if (patch.weeklyCount !== undefined) {
      if (isLab) {
        body.labPeriodsPerWeek = patch.weeklyCount;
        body.theoryPeriodsPerWeek = 0;
      } else {
        body.theoryPeriodsPerWeek = patch.weeklyCount;
        body.labPeriodsPerWeek = 0;
      }
    }
  }
  return body;
}
