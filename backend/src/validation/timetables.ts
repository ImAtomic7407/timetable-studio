import { z } from "zod";

export const createTimetableSchema = z.object({
  name: z.string().min(1, "Name is required"),
  note: z.string().optional(),
  fromId: z.string().optional(),
  configFromId: z.string().optional(),
  /** Start from the whole college (every stream) instead of the CS school alone. */
  wholeCollege: z.boolean().optional(),
}).refine((d) => !(d.wholeCollege && (d.fromId || d.configFromId)), {
  message: "A whole-college timetable starts fresh; it cannot also copy another timetable",
  path: ["wholeCollege"],
});

export const updateTimetableMetaSchema = z.object({
  name: z.string().min(1).optional(),
  note: z.string().optional(),
});

export const patchCellsSchema = z.object({
  version: z.number().int(),
  changes: z.record(
    z.string(),
    z.object({
      subjectId: z.string().nullable(),
      teacherId: z.string().nullable(),
      roomId: z.string().nullable(),
      locked: z.boolean(),
      note: z.string(),
    })
  ),
});

export const patchConfigSchema = z.object({
  version: z.number().int(),
  config: z.record(z.string(), z.any()),
});

export const duplicateTimetableSchema = z.object({
  name: z.string().min(1, "Name is required"),
});

export const importConfigSchema = z.object({
  sourceId: z.string().min(1, "sourceId is required"),
});

export const editAccessSchema = z.object({
  editAccess: z.enum(["OPEN", "LISTED"]),
  editorIds: z.array(z.string().min(1).max(64)).max(200).default([]),
});

export const generateTimetableSchema = z.object({
  timeLimitSeconds: z.number().int().min(5).max(300).optional(),
  seed: z.number().int().optional(),
});

/**
 * A request for other ways to arrange one corner of the week. Every list is
 * optional, but at least one choice has to be made — the service says so
 * plainly when nothing can move.
 */
export const variationsSchema = z.object({
  scope: z.object({
    sectionIds: z.array(z.string()).optional(),
    subjectIds: z.array(z.string()).optional(),
    teacherIds: z.array(z.string()).optional(),
    days: z.array(z.string()).optional(),
    cellKeys: z.array(z.string()).optional(),
  }).default({}),
  keepClear: z.array(z.object({
    sectionId: z.string(),
    day: z.string(),
    period: z.number().int(),
    subjectId: z.string().nullable().optional(),
  })).optional(),
  ripple: z.enum(["none", "few", "open"]).optional(),
  count: z.number().int().min(1).max(5).optional(),
  seed: z.number().int().optional(),
  timeLimitSeconds: z.number().int().min(5).max(60).optional(),
});
