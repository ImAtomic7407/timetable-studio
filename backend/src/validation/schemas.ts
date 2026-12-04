import { z } from "zod";

/**
 * Input validation at the HTTP edge. These check *shape* (types, required
 * fields, enum membership); the services own the cross-row domain rules
 * (year-in-stream, subject kind coherence, referential existence). Keeping the
 * two apart means the service layer is safe to call from anywhere, not only
 * behind these schemas.
 */

const RoomType = z.enum(["CLASSROOM", "COMPUTER_LAB", "SCIENCE_LAB", "SEMINAR_HALL"]);
const SubjectKind = z.enum(["THEORY", "LAB", "COMBINED"]);
const Designation = z.enum(["FACULTY", "HOD", "DEAN", "VP"]);
const EmploymentType = z.enum(["FULL_TIME", "PART_TIME", "GUEST"]);
const Tier = z.enum(["PRIMARY", "SECONDARY"]);
const DayOfWeek = z.enum(["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"]);

const nonEmpty = z.string().trim().min(1);
const posInt = z.number().int().positive();

export const streamCreate = z.object({
  code: nonEmpty,
  name: nonEmpty,
  durationYears: posInt.optional(),
});
export const streamUpdate = streamCreate.partial();

export const roomCreate = z.object({
  name: nonEmpty,
  type: RoomType,
  capacity: posInt.nullish(),
});
export const roomUpdate = roomCreate.partial();

export const subjectCreate = z.object({
  streamId: nonEmpty,
  year: posInt,
  code: nonEmpty,
  name: nonEmpty,
  kind: SubjectKind,
  theoryPeriodsPerWeek: z.number().int().min(0).optional(),
  labPeriodsPerWeek: z.number().int().min(0).optional(),
  semesterTotalPeriods: z.number().int().min(0).nullish(),
  requiredLabRoomType: RoomType.nullish(),
  notes: z.string().nullish(),
});
export const subjectUpdate = subjectCreate.omit({ streamId: true }).partial();

export const sectionCreate = z.object({
  streamId: nonEmpty,
  yearNumber: posInt,
  label: nonEmpty,
  freePeriodsPerWeek: z.number().int().min(0).optional(),
});
export const sectionUpdate = sectionCreate.omit({ streamId: true }).partial();

export const teacherCreate = z.object({
  employeeCode: nonEmpty,
  name: nonEmpty,
  designation: Designation.optional(),
  employmentType: EmploymentType.optional(),
  maxPeriodsPerWeek: posInt.optional(),
  maxClassesPerDay: posInt.optional(),
  maxConsecutivePeriods: posInt.optional(),
});
export const teacherUpdate = teacherCreate.partial();
export const teacherLeft = z.object({
  leftOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Give the date as YYYY-MM-DD"),
  reason: z.string().max(200).nullish(),
});
export const teacherMerge = z.object({ into: nonEmpty });
/** A timetable id ("english-dept") to point at this teacher. */
export const teacherLink = z.object({ key: z.string().trim().min(1).max(100) });

export const specializationSet = z.object({ subjectId: nonEmpty, tier: Tier });
export const streamAssign = z.object({ streamId: nonEmpty, isPrimary: z.boolean().optional() });
export const availabilityCreate = z.object({
  dayOfWeek: DayOfWeek,
  periodNumber: posInt.nullish(),
  reason: z.string().nullish(),
});

// ---- Auth, users & roles (added 2026-09-04) --------------------------------

// A role key / permission key style slug: lowercase, digits, dots, dashes.
const slug = z.string().trim().min(1).max(50).regex(/^[a-z][a-z0-9.\-]*$/,
  "must be lowercase letters, digits, dots or dashes");

export const confirmBirthBody = z.object({ challenge: z.string().min(8).max(200), birthDate: z.string().min(1).max(40) });

export const loginBody = z.object({
  username: nonEmpty,
  password: z.string().min(1).max(200),
  /** Ask for the date of birth even on a known device. */
  birthCheck: z.boolean().optional(),
});

export const qrLoginBody = z.object({ code: z.string().min(8).max(256), birthCheck: z.boolean().optional() });

// ---- Face sign-in (design: docs/design-face-login.md) ----
const b64 = z.string().min(8).max(4096).regex(/^[A-Za-z0-9+/_=-]+$/);
const faceTemplates = z.array(b64).min(3).max(5);
export const faceLoginBody = z.object({
  nonce: z.string().min(8).max(200),
  modelVersion: z.string().min(1).max(60),
  dtype: z.enum(["f16", "f32"]),
  templates: faceTemplates,
  attempts: z.array(z.object({ deviceId: z.string().min(1).max(100), signature: b64 })).min(1).max(8),
});
export const faceRegisterBody = z.object({
  password: z.string().min(1).max(200),
  /** Ask for the date of birth even on a known device. */
  birthCheck: z.boolean().optional(),
  modelVersion: z.string().min(1).max(60),
  dtype: z.enum(["f16", "f32"]),
  templates: faceTemplates,
  quality: z.number().min(0).max(1),
  noticeVersion: z.string().min(1).max(60),
  consent: z.literal(true),
  deviceLabel: z.string().min(1).max(60),
  publicKey: b64,
});

/** The developer setting a person's face: the developer's own password confirms it. */
export const faceRegisterForBody = faceRegisterBody.omit({ password: true }).extend({
  adminPassword: z.string().min(1).max(200),
});

export const userCreate = z.object({
  username: slug,
  name: nonEmpty,
  roleId: nonEmpty,
  teacherId: nonEmpty.nullish(),
  designation: z.string().trim().max(100).nullish(),
  password: z.string().min(8).max(200).optional(),
});
export const userUpdate = z.object({
  name: nonEmpty.optional(),
  roleId: nonEmpty.optional(),
  isActive: z.boolean().optional(),
  teacherId: nonEmpty.nullish(),
});

export const roleCreate = z.object({
  key: slug,
  name: nonEmpty,
  description: z.string().nullish(),
  permissions: z.array(z.string()).optional(),
});
export const roleUpdate = z.object({
  name: nonEmpty.optional(),
  description: z.string().nullish(),
});
export const rolePermissionsSet = z.object({
  permissions: z.array(z.string()),
});

/**
 * One rule's GLOBAL setting. `isHard` is deliberately absent: the service
 * derives it from the weight, so there is no way to send a weight of 40 and
 * claim it is a wall. `params` is a flat bag of numbers — every rule's
 * parameters in the app's rule book (max, spread, lunchAfter) are counts.
 */
export const ruleConfigWrite = z.object({
  weight: z.number().int().min(0).max(100),
  notes: z.string().nullish(),
  params: z.record(z.string(), z.number()).nullish(),
  special: z.boolean().optional(),
});
