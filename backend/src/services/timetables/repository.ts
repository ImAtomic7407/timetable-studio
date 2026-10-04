import { PrismaClient, TimetableStage, GenerationStatus } from "@prisma/client";
import { withAllRules, type Timetable, type TimetableStatus, type GenerationSummary } from "@core";

export function mapStageToStatus(stage: TimetableStage): TimetableStatus {
  switch (stage) {
    case TimetableStage.DRAFT:
      return "draft";
    case TimetableStage.FINALIZED:
      return "finalized";
    case TimetableStage.PUBLISHED:
      return "published";
    case TimetableStage.ARCHIVED:
      return "archived";
  }
}

export function mapStatusToStage(status: TimetableStatus): TimetableStage {
  switch (status) {
    case "draft":
      return TimetableStage.DRAFT;
    case "finalized":
      return TimetableStage.FINALIZED;
    case "published":
      return TimetableStage.PUBLISHED;
    case "archived":
      return TimetableStage.ARCHIVED;
  }
}

/** A stored config made before a rule existed is read with that rule added at its starting weight. */
function withRules(config: any) {
  return Array.isArray(config.rules) ? { ...config, rules: withAllRules(config.rules) } : config;
}

export function mapDbToTimetable(dbRow: any): Timetable {
  return {
    id: dbRow.id,
    name: dbRow.name,
    note: dbRow.note,
    status: mapStageToStatus(dbRow.stage),
    version: dbRow.version ?? 1,
    createdAt: dbRow.createdAt.toISOString(),
    updatedAt: dbRow.updatedAt.toISOString(),
    createdBy: dbRow.createdByName,
    basedOnId: dbRow.basedOnId,
    basedOnName: dbRow.basedOnName,
    configFromId: dbRow.configFromId,
    configFromName: dbRow.configFromName,
    cells: (dbRow.cells as any) || {},
    config: withRules((dbRow.config as any) || {}),
    lastGeneration: (dbRow.lastGeneration as GenerationSummary) || null,
  };
}
