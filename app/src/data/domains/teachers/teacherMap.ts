import type { CellSlot, Day, Period, Teacher } from "../../../domain/types";

export type BackendTeacherDTO = {
  id: string;
  employeeCode: string;
  name: string;
  designation: "FACULTY" | "HOD" | "DEAN" | "VP";
  employmentType: "FULL_TIME" | "PART_TIME" | "GUEST";
  maxPeriodsPerWeek: number;
  maxClassesPerDay: number;
  maxConsecutivePeriods: number;
};

export type BackendTeacherDetailDTO = BackendTeacherDTO & {
  subjectSpecializations?: { subjectId: string; tier: "PRIMARY" | "SECONDARY"; subject: unknown }[];
  availabilityBlocks?: { id: string; dayOfWeek: string; periodNumber: number | null; reason: string | null }[];
  streamAssignments?: { streamId: string; isPrimary: boolean; stream: unknown }[];
};

export type BackendCreateBody = {
  employeeCode: string;
  name: string;
  designation?: "FACULTY" | "HOD" | "DEAN" | "VP";
  employmentType?: "FULL_TIME" | "PART_TIME" | "GUEST";
  maxPeriodsPerWeek?: number;
  maxClassesPerDay?: number;
  maxConsecutivePeriods?: number;
};

export type BackendUpdateBody = Partial<BackendCreateBody>;

export function slug(name: string): string {
  const s = name.trim().replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return s ? s : "TEACHER";
}

export function deriveDepartment(designation?: string): string {
  switch (designation) {
    case "FACULTY":
      return "Faculty";
    case "HOD":
      return "HOD";
    case "DEAN":
      return "Dean";
    case "VP":
      return "VP";
    default:
      return "Faculty";
  }
}

export function titleCaseDay(dayOfWeek: string): Day {
  const upper = dayOfWeek.toUpperCase();
  switch (upper) {
    case "MONDAY":
      return "Monday";
    case "TUESDAY":
      return "Tuesday";
    case "WEDNESDAY":
      return "Wednesday";
    case "THURSDAY":
      return "Thursday";
    case "FRIDAY":
      return "Friday";
    case "SATURDAY":
      return "Saturday";
    default:
      return "Monday";
  }
}

function parseAvailabilityBlocks(blocks?: BackendTeacherDetailDTO["availabilityBlocks"]): CellSlot[] {
  if (!blocks || blocks.length === 0) return [];
  const slots: CellSlot[] = [];
  for (const block of blocks) {
    const day = titleCaseDay(block.dayOfWeek);
    if (block.periodNumber !== null && block.periodNumber >= 1 && block.periodNumber <= 5) {
      slots.push({ day, period: block.periodNumber as Period });
    } else if (block.periodNumber === null) {
      for (const p of [1, 2, 3, 4, 5] as const) {
        slots.push({ day, period: p });
      }
    }
  }
  return slots;
}

export function toAppTeacher(dto: BackendTeacherDTO | BackendTeacherDetailDTO): Teacher {
  const detail = dto as BackendTeacherDetailDTO;
  // TODO(wiring): email not on backend teacher.
  // TODO(wiring): prefersEarly not on backend teacher.
  // TODO(wiring): note not on backend teacher.
  // TODO(wiring): map specializations once the Subjects domain is wired.
  return {
    id: dto.id,
    name: dto.name,
    department: deriveDepartment(dto.designation), // TODO(wiring): backend teacher has no department column; display-only until one is added.
    email: "",
    maxPerDay: dto.maxClassesPerDay,
    maxPerWeek: dto.maxPeriodsPerWeek,
    unavailable: parseAvailabilityBlocks(detail.availabilityBlocks),
    prefersEarly: false,
    note: "",
    primarySubjectIds: [],
  };
}

export function toCreateBody(input: Omit<Teacher, "id">): BackendCreateBody {
  // TODO(wiring): backend teacher has no department column; display-only until one is added.
  // TODO(wiring): email not on backend teacher.
  // TODO(wiring): availability write-back is a later slice.
  // TODO(wiring): prefersEarly not on backend teacher.
  // TODO(wiring): note not on backend teacher.
  // TODO(wiring): map specializations once the Subjects domain is wired.
  return {
    employeeCode: slug(input.name).toUpperCase(),
    name: input.name,
    maxClassesPerDay: input.maxPerDay,
    maxPeriodsPerWeek: input.maxPerWeek,
  };
}

export function toUpdateBody(patch: Partial<Teacher>): BackendUpdateBody {
  // TODO(wiring): backend teacher has no department column; display-only until one is added.
  // TODO(wiring): email not on backend teacher.
  // TODO(wiring): availability write-back is a later slice.
  // TODO(wiring): prefersEarly not on backend teacher.
  // TODO(wiring): note not on backend teacher.
  // TODO(wiring): map specializations once the Subjects domain is wired.
  const body: BackendUpdateBody = {};
  if (patch.name !== undefined) {
    body.name = patch.name;
    body.employeeCode = slug(patch.name).toUpperCase();
  }
  if (patch.maxPerDay !== undefined) {
    body.maxClassesPerDay = patch.maxPerDay;
  }
  if (patch.maxPerWeek !== undefined) {
    body.maxPeriodsPerWeek = patch.maxPerWeek;
  }
  return body;
}
