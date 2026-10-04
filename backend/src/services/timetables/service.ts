import { Prisma, PrismaClient, TimetableStage } from "@prisma/client";
import {
  loadCsSchoolConfig,
  evaluate,
  slotExists,
  applyFixedBlocks,
  isFixedSlot,
  type Timetable,
  type TimetableConfig,
  type Cell,
  type CellKey,
} from "@core";
import { mapDbToTimetable, mapStageToStatus, mapStatusToStage } from "./repository";
import { canEditCells, canEditConfig, canFinalize, canReopen, canPublish, canDelete } from "./stages";
import { recordAudit } from "../audit.js";
import { ConflictError, ForbiddenError, NotFoundError, ServiceError, ValidationError } from "../errors.js";
import { RULE_KEY_BY_ID, type Rule, type Violation } from "@core";
import { listRuleBook } from "../rules.js";
import { syncTeacherAccounts } from "../teacherAccounts.js";

/**
 * A draft built from nothing takes the college's saved rule book: a rule someone
 * has saved keeps that weight, note and numbers; one never saved keeps the data
 * file's default.
 */
async function withRuleBook(rules: Rule[]): Promise<Rule[]> {
  const book = new Map((await listRuleBook()).map((e) => [e.key, e] as const));
  return rules.map((r) => {
    const saved = book.get(RULE_KEY_BY_ID[r.id] ?? "");
    if (!saved || saved.weight === null) return r;
    return { ...r, weight: saved.weight, params: { ...r.params, ...(saved.params ?? {}) }, note: saved.notes ?? r.note };
  });
}

/** The version the client sent is not the stored one: someone else saved first. */
export class VersionConflictError extends ServiceError {
  constructor() {
    super("Someone else changed this timetable — reload it and try again", 409, "version_conflict");
  }
}

export class NonePublishedError extends ServiceError {
  constructor() {
    super("No timetable is published yet", 404, "none_published");
  }
}

/** Publishing is refused while any rule set to 100 is broken; the first few are attached. */
export class ValidationFailedError extends ServiceError {
  constructor(violations: Violation[]) {
    super(
      `${violations.length} rule${violations.length === 1 ? "" : "s"} that must never be broken ${violations.length === 1 ? "is" : "are"} broken — fix ${violations.length === 1 ? "it" : "them"} before publishing`,
      422,
      "validation_failed",
      { violations: violations.slice(0, 20) },
    );
  }
}

/** A row's stage forbids the change; the message names the stage in plain words. */
function stageRefused(what: string, status: string): ConflictError {
  return new ConflictError(`This timetable is ${status}, so ${what}`);
}

export async function listTimetables(
  prisma: PrismaClient,
  canReadDrafts: boolean
) {
  const where = canReadDrafts ? {} : { stage: TimetableStage.PUBLISHED };
  const rows = await prisma.timetable.findMany({
    where,
    orderBy: { updatedAt: "desc" },
    select: {
      id: true,
      name: true,
      note: true,
      stage: true,
      basedOnId: true,
      basedOnName: true,
      configFromId: true,
      configFromName: true,
      createdByName: true,
      version: true,
      updatedAt: true,
      createdAt: true,
      cells: true,
      lastGeneration: true,
    },
  });

  return rows.map((r) => {
    const cellsMap = (r.cells as Record<string, Cell>) || {};
    const filledCount = Object.values(cellsMap).filter((c) => !!c?.subjectId).length;

    return {
      id: r.id,
      name: r.name,
      note: r.note,
      status: mapStageToStatus(r.stage),
      lineage: {
        basedOnId: r.basedOnId,
        basedOnName: r.basedOnName,
        configFromId: r.configFromId,
        configFromName: r.configFromName,
      },
      filledCount,
      version: r.version,
      updatedAt: r.updatedAt.toISOString(),
      createdAt: r.createdAt.toISOString(),
      createdByName: r.createdByName,
      lastGeneration: r.lastGeneration,
    };
  });
}

export async function getPublishedTimetable(prisma: PrismaClient): Promise<Timetable> {
  const row = await prisma.timetable.findFirst({
    where: { stage: TimetableStage.PUBLISHED },
  });
  if (!row) throw new NonePublishedError();
  return mapDbToTimetable(row);
}

export async function getTimetableById(
  prisma: PrismaClient,
  id: string,
  canReadDrafts: boolean
): Promise<Timetable> {
  const row = await prisma.timetable.findUnique({ where: { id } });
  if (!row) throw new NotFoundError("Timetable", id);

  if (row.stage !== TimetableStage.PUBLISHED && !canReadDrafts) {
    throw new ForbiddenError("Access denied");
  }

  return mapDbToTimetable(row);
}

export async function createTimetable(
  prisma: PrismaClient,
  user: { id: string; name: string },
  data: { name: string; note?: string; fromId?: string; configFromId?: string }
): Promise<Timetable> {
  let config: TimetableConfig = loadCsSchoolConfig();
  if (!data.fromId && !data.configFromId) config = { ...config, rules: await withRuleBook(config.rules) };
  let cells: Record<string, Cell> = {};
  let basedOnName: string | null = null;
  let configFromName: string | null = null;

  if (data.fromId) {
    const fromRow = await prisma.timetable.findUnique({ where: { id: data.fromId } });
    if (fromRow) {
      config = (fromRow.config as any) || config;
      cells = (fromRow.cells as any) || cells;
      basedOnName = fromRow.name;
    }
  }

  if (data.configFromId) {
    const cfgRow = await prisma.timetable.findUnique({ where: { id: data.configFromId } });
    if (cfgRow) {
      config = (cfgRow.config as any) || config;
      configFromName = cfgRow.name;
    }
  }

  const row = await prisma.timetable.create({
    data: {
      name: data.name,
      note: data.note || "",
      stage: TimetableStage.DRAFT,
      // The college's own Saturday blocks are part of the week from the moment
      // it exists, not from the first time someone generates.
      cells: applyFixedBlocks(config, cells) as any,
      config: config as any,
      basedOnId: data.fromId || null,
      basedOnName,
      configFromId: data.configFromId || null,
      configFromName,
      createdByUserId: user.id,
      createdByName: user.name,
      version: 1,
    },
  });

  await recordAudit({
    action: "timetable.create",
    actorUserId: user.id,
    targetType: "timetable",
    targetId: row.id,
    detail: { name: row.name },
  });

  await syncTeacherAccounts();
  return mapDbToTimetable(row);
}

export async function patchCells(
  prisma: PrismaClient,
  id: string,
  user: { id: string },
  version: number,
  changes: Record<CellKey, Cell>
): Promise<{ version: number; updatedAt: string }> {
  const row = await prisma.timetable.findUnique({ where: { id } });
  if (!row) throw new NotFoundError("Timetable", id);

  const status = mapStageToStatus(row.stage);
  if (!canEditCells(status)) {
    throw stageRefused("its slots can no longer be changed", status);
  }

  if (row.version !== version) {
    throw new VersionConflictError();
  }

  const currentCells = (row.cells as Record<string, Cell>) || {};
  const currentConfig = (row.config as TimetableConfig) || loadCsSchoolConfig();
  const grid = currentConfig.grid;

  const updatedCells = { ...currentCells };

  for (const [key, changeCell] of Object.entries(changes)) {
    const [sectionId, day, periodStr] = key.split("|");
    const period = Number(periodStr);
    const sec = currentConfig.sections.find((s) => s.id === sectionId);

    if (!sec || !slotExists(grid, sec.year, day as any, period)) {
      throw new ValidationError(`Period ${periodStr} on ${day} is not part of ${sec?.name ?? sectionId}'s day`);
    }

    if (isFixedSlot(currentConfig, sectionId, day, period)) {
      throw new ValidationError(
        `${day} period ${periodStr} is fixed by the college for ${sec.name} and cannot be changed here`
      );
    }

    const existing = updatedCells[key];
    if (existing?.locked) {
      // Locked cell may only toggle its locked flag
      updatedCells[key] = {
        ...existing,
        locked: changeCell.locked,
      };
    } else {
      updatedCells[key] = { ...changeCell };
    }
  }

  const updatedRow = await prisma.timetable.update({
    where: { id },
    data: {
      cells: updatedCells as any,
      version: { increment: 1 },
    },
  });

  await recordAudit({
    action: "timetable.cells",
    actorUserId: user.id,
    targetType: "timetable",
    targetId: id,
    detail: { count: Object.keys(changes).length },
  });

  return {
    version: updatedRow.version,
    updatedAt: updatedRow.updatedAt.toISOString(),
  };
}

export async function patchConfig(
  prisma: PrismaClient,
  id: string,
  user: { id: string },
  version: number,
  configPatch: Partial<TimetableConfig>
): Promise<{ version: number; config: TimetableConfig }> {
  const row = await prisma.timetable.findUnique({ where: { id } });
  if (!row) throw new NotFoundError("Timetable", id);

  const status = mapStageToStatus(row.stage);
  if (!canEditConfig(status)) {
    throw stageRefused("its setup is sealed", status);
  }

  if (row.version !== version) {
    throw new VersionConflictError();
  }

  const currentConfig = (row.config as TimetableConfig) || loadCsSchoolConfig();
  const nextConfig: TimetableConfig = {
    ...currentConfig,
    ...configPatch,
  };

  const updatedRow = await prisma.timetable.update({
    where: { id },
    data: {
      config: nextConfig as any,
      version: { increment: 1 },
    },
  });

  await recordAudit({
    action: "timetable.config",
    actorUserId: user.id,
    targetType: "timetable",
    targetId: id,
    detail: { keys: Object.keys(configPatch) },
  });

  // A teacher added or renamed here needs a login and a QR card.
  await syncTeacherAccounts();
  return {
    version: updatedRow.version,
    config: mapDbToTimetable(updatedRow).config,
  };
}

export async function updateTimetableMeta(
  prisma: PrismaClient,
  id: string,
  user: { id: string },
  data: { name?: string; note?: string }
): Promise<Timetable> {
  const row = await prisma.timetable.findUnique({ where: { id } });
  if (!row) throw new NotFoundError("Timetable", id);

  if (row.stage === TimetableStage.ARCHIVED) {
    throw stageRefused("it can no longer be renamed", "archived");
  }

  const updatedRow = await prisma.timetable.update({
    where: { id },
    data: {
      name: data.name ?? row.name,
      note: data.note ?? row.note,
    },
  });

  return mapDbToTimetable(updatedRow);
}

export async function duplicateTimetable(
  prisma: PrismaClient,
  id: string,
  user: { id: string; name: string },
  name: string
): Promise<Timetable> {
  const source = await prisma.timetable.findUnique({ where: { id } });
  if (!source) throw new NotFoundError("Timetable", id);

  const dup = await prisma.timetable.create({
    data: {
      name,
      note: source.note,
      stage: TimetableStage.DRAFT,
      cells: source.cells as any,
      config: source.config as any,
      basedOnId: source.id,
      basedOnName: source.name,
      createdByUserId: user.id,
      createdByName: user.name,
      version: 1,
    },
  });

  await recordAudit({
    action: "timetable.duplicate",
    actorUserId: user.id,
    targetType: "timetable",
    targetId: dup.id,
    detail: { fromId: source.id, name },
  });

  return mapDbToTimetable(dup);
}

export async function importConfig(
  prisma: PrismaClient,
  id: string,
  sourceId: string,
  user: { id: string }
): Promise<Timetable> {
  const target = await prisma.timetable.findUnique({ where: { id } });
  if (!target) throw new NotFoundError("Timetable", id);

  const status = mapStageToStatus(target.stage);
  if (!canEditConfig(status)) {
    throw stageRefused("another setup can't be brought into it", status);
  }

  const source = await prisma.timetable.findUnique({ where: { id: sourceId } });
  if (!source) throw new NotFoundError("Timetable", sourceId);

  const updatedRow = await prisma.timetable.update({
    where: { id },
    data: {
      config: source.config as any,
      configFromId: source.id,
      configFromName: source.name,
      version: { increment: 1 },
    },
  });

  await recordAudit({
    action: "timetable.importConfig",
    actorUserId: user.id,
    targetType: "timetable",
    targetId: id,
    detail: { sourceId: source.id },
  });

  await syncTeacherAccounts();
  return mapDbToTimetable(updatedRow);
}

export async function finalizeTimetable(
  prisma: PrismaClient,
  id: string,
  user: { id: string }
): Promise<Timetable> {
  const row = await prisma.timetable.findUnique({ where: { id } });
  if (!row) throw new NotFoundError("Timetable", id);

  const status = mapStageToStatus(row.stage);
  if (!canFinalize(status)) {
    throw stageRefused("it can't be finalized", status);
  }

  const updatedRow = await prisma.timetable.update({
    where: { id },
    data: { stage: TimetableStage.FINALIZED },
  });

  await recordAudit({
    action: "timetable.finalize",
    actorUserId: user.id,
    targetType: "timetable",
    targetId: id,
  });

  return mapDbToTimetable(updatedRow);
}

export async function reopenTimetable(
  prisma: PrismaClient,
  id: string,
  user: { id: string }
): Promise<Timetable> {
  const row = await prisma.timetable.findUnique({ where: { id } });
  if (!row) throw new NotFoundError("Timetable", id);

  const status = mapStageToStatus(row.stage);
  if (!canReopen(status)) {
    throw stageRefused("only a finalized timetable can be reopened", status);
  }

  const updatedRow = await prisma.timetable.update({
    where: { id },
    data: { stage: TimetableStage.DRAFT },
  });

  await recordAudit({
    action: "timetable.reopen",
    actorUserId: user.id,
    targetType: "timetable",
    targetId: id,
  });

  return mapDbToTimetable(updatedRow);
}

export async function publishTimetable(
  prisma: PrismaClient,
  id: string,
  user: { id: string }
): Promise<Timetable> {
  const row = await prisma.timetable.findUnique({ where: { id } });
  if (!row) throw new NotFoundError("Timetable", id);

  const status = mapStageToStatus(row.stage);
  if (!canPublish(status)) {
    throw stageRefused("finalize it before publishing", status);
  }

  const t = mapDbToTimetable(row);
  const violations = evaluate({
    cells: t.cells,
    sections: t.config.sections,
    subjects: Object.fromEntries(t.config.subjects.map((s) => [s.id, s])),
    teachers: Object.fromEntries(t.config.teachers.map((tr) => [tr.id, tr])),
    batchSubjects: t.config.batchSubjects,
    sharedRoomIds: new Set(t.config.rooms.filter((r) => r.shared).map((r) => r.id)),
    labRoomIds: new Set(t.config.rooms.filter((r) => r.kind === "lab").map((r) => r.id)),
    rules: Object.fromEntries(t.config.rules.map((r) => [r.id, r])),
    grid: t.config.grid,
  });

  const wallViolations = violations.filter((v) => v.weight >= 100);
  if (wallViolations.length > 0) {
    throw new ValidationFailedError(wallViolations);
  }

  // Transaction: Archive current published timetable, set this to PUBLISHED
  let publishedRow;
  try {
    publishedRow = await prisma.$transaction(async (tx) => {
      await tx.timetable.updateMany({
        where: { stage: TimetableStage.PUBLISHED },
        data: { stage: TimetableStage.ARCHIVED },
      });

      return await tx.timetable.update({
        where: { id },
        data: { stage: TimetableStage.PUBLISHED },
      });
    });
  } catch (e) {
    // The single-published index is the guarantee; losing that race is a conflict, not a crash.
    if (e instanceof Prisma.PrismaClientKnownRequestError && (e.code === "P2002" || e.code === "P2034")) {
      throw new ConflictError("Another timetable was published at the same moment — reload and try again");
    }
    throw e;
  }

  await recordAudit({
    action: "timetable.publish",
    actorUserId: user.id,
    targetType: "timetable",
    targetId: id,
  });

  return mapDbToTimetable(publishedRow);
}

export async function deleteTimetable(
  prisma: PrismaClient,
  id: string,
  user: { id: string }
): Promise<void> {
  const row = await prisma.timetable.findUnique({ where: { id } });
  if (!row) throw new NotFoundError("Timetable", id);

  const status = mapStageToStatus(row.stage);
  if (!canDelete(status)) {
    throw stageRefused("it can't be deleted", status);
  }

  await prisma.timetable.delete({ where: { id } });

  await recordAudit({
    action: "timetable.delete",
    actorUserId: user.id,
    targetType: "timetable",
    targetId: id,
  });
}

export async function checkTimetable(prisma: PrismaClient, id: string) {
  const row = await prisma.timetable.findUnique({ where: { id } });
  if (!row) throw new NotFoundError("Timetable", id);

  const t = mapDbToTimetable(row);
  const violations = evaluate({
    cells: t.cells,
    sections: t.config.sections,
    subjects: Object.fromEntries(t.config.subjects.map((s) => [s.id, s])),
    teachers: Object.fromEntries(t.config.teachers.map((tr) => [tr.id, tr])),
    batchSubjects: t.config.batchSubjects,
    sharedRoomIds: new Set(t.config.rooms.filter((r) => r.shared).map((r) => r.id)),
    labRoomIds: new Set(t.config.rooms.filter((r) => r.kind === "lab").map((r) => r.id)),
    rules: Object.fromEntries(t.config.rules.map((r) => [r.id, r])),
    grid: t.config.grid,
  });

  const hard = violations.filter((v) => v.weight >= 100);
  const soft = violations.filter((v) => v.weight < 100);

  return { violations, hard: hard.length, soft: soft.length };
}
