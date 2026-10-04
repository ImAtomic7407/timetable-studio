import csSchoolData from "../data/cs-school-2026-27.json";
import { type TimetableConfig } from "./types";

export function loadCsSchoolConfig(data: any = csSchoolData): TimetableConfig {
  return data as TimetableConfig;
}

/**
 * A teacher's employee code, derived from their id without the title
 * (`dr-pranav-v` -> `PRANAV-V`). The importer stores it on the Teacher row and
 * the app uses it to find the teacher behind a signed-in account.
 */
export function teacherCodeFor(id: string): string {
  return id.replace(/^(dr|mr|mrs|ms|fr|sr|prof)-/, "").toUpperCase();
}

/**
 * Periods a week each teacher carries, taken from the college's own sheet. The
 * four class guides carry one more than the sheet shows, because Foundation &
 * Mentoring on Saturday is their class too: Dr Mohan, Dr Pranav V, Mr Rohan and
 * Fr Joseph each guide one first-semester class.
 */
export const EXPECTED_TEACHER_LOADS: Record<string, number> = {
  "dr-mohan": 14,
  "dr-ravi": 19,
  "dr-sunita": 15,
  "dr-pranav-v": 5,
  "dr-pradeep": 17,
  "ms-vidya": 15,
  "mr-samar": 19,
  "ms-siya": 16,
  "ms-sara": 19,
  "ms-anaya": 22,
  "mr-rohan": 13,
  // Mathematical Foundation, five periods in each of the four first-year classes.
  "mr-aarav": 20,
  "fr-joseph": 5,
  "new-teacher-01": 16,
};

export function validateCsSchool(config: TimetableConfig = loadCsSchoolConfig()): {
  valid: boolean;
  teacherLoads: Record<string, number>;
  labDemand: number;
  errors: string[];
} {
  const errors: string[] = [];
  const teacherLoads: Record<string, number> = {};

  for (const t of config.teachers) {
    if (!t.pool) {
      teacherLoads[t.id] = 0;
    }
  }

  let labDemand = 0;
  const subjectsMap = new Map(config.subjects.map((s) => [s.id, s]));

  for (const bs of config.batchSubjects) {
    if (bs.teacherId && teacherLoads[bs.teacherId] !== undefined) {
      teacherLoads[bs.teacherId] += bs.weeklyCount;
    }

    const sub = subjectsMap.get(bs.subjectId);
    if (sub?.kind === "lab") {
      labDemand += bs.weeklyCount;
    }
  }

  // Check expected teacher loads
  for (const [tid, expectedLoad] of Object.entries(EXPECTED_TEACHER_LOADS)) {
    const actual = teacherLoads[tid];
    if (actual !== expectedLoad) {
      errors.push(`Teacher load mismatch for '${tid}': expected ${expectedLoad}, got ${actual}`);
    }
  }

  return {
    valid: errors.length === 0,
    teacherLoads,
    labDemand,
    errors,
  };
}
