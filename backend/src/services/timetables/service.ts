import { Prisma, PrismaClient, TimetableStage } from "@prisma/client";
import {
  loadCsSchoolConfig,
  loadCollegeConfig,
  evaluate,
  slotExists,
  applyFixedBlocks,
  isFixedSlot,
  type Timetable,
  type TimetableConfig,
  type Cell,
  type CellKey,
  type ConfigKey,
} from "@core";
import { mapDbToTimetable, mapStageToStatus, mapStatusToStage } from "./repository";
import { canEditCells, canEditConfig, canFinalize, canReopen, canPublish, canDelete } from "./stages";
import { recordAudit } from "../audit.js";
import { ConflictError, ForbiddenError, NotFoundError, ServiceError, ValidationError } from "../errors.js";
import { RULE_KEY_BY_ID, type Rule, type Violation } from "@core";
import { listRuleBook } from "../rules.js";
import { checkTimetableTeachers } from "../teacherKeys.js";
import { syncCatalog } from "../classCatalog.js";
import { recordSnaps, snapOf, snapshot, tracked, type Snap } from "../history.js";
import { assertMayEdit } from "./editRights.js";
import { cached } from "../../cache/index.js";

type TimetableRow = Prisma.TimetableGetPayload<object>;
const NO_ROWS: Snap = new Map();

/**
 * One write to one timetable. The row is locked, read and checked (the edit
 * right on this draft, then whatever `work` checks), changed, and the change
 * kept in the history, all in one transaction: two saves at the same moment
 * wait for each other instead of one quietly losing the other's slots.
 */
async function changeRow<T>(
  prisma: PrismaClient,
  id: string,
  actorId: string,
  work: (tx: Prisma.TransactionClient, row: TimetableRow) => Promise<{ row: TimetableRow; out: T; action: string; summary: string; count?: number }>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "Timetable" WHERE id = ${id} FOR UPDATE`;
    const row = await tx.timetable.findUnique({ where: { id } });
    if (!row) throw new NotFoundError("Timetable", id);
    await assertMayEdit(tx, row, actorId);
    const done = await work(tx, row);
    await recordSnaps(tx, { actorId, area: "timetables", action: done.action, summary: done.summary, count: done.count, targetId: id },
      snapOf("Timetable", [row]), snapOf("Timetable", [done.row]));
    return done.out;
  }, { timeout: 20_000 });
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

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
  // Every timetable's whole grid is read just to count filled cells: kept in the read cache
  // (cleared by any Timetable write). Same answer for everyone with the same draft right.
  return cached(`timetables:list:${canReadDrafts ? "all" : "published"}`, () => readTimetableList(prisma, canReadDrafts));
}

async function readTimetableList(prisma: PrismaClient, canReadDrafts: boolean) {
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
      editAccess: true,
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
      editAccess: r.editAccess,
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
  // The row is cached by id; the draft check stays outside, so it runs on every read.
  const found = await cached(`timetables:one:${id}`, async () => {
    const row = await prisma.timetable.findUnique({ where: { id } });
    return row ? { published: row.stage === TimetableStage.PUBLISHED, timetable: mapDbToTimetable(row) } : null;
  });
  if (!found) throw new NotFoundError("Timetable", id);

  if (!found.published && !canReadDrafts) {
    throw new ForbiddenError("Access denied");
  }

  return found.timetable;
}

export async function createTimetable(
  prisma: PrismaClient,
  user: { id: string; name: string },
  data: { name: string; note?: string; fromId?: string; configFromId?: string; wholeCollege?: boolean }
): Promise<Timetable> {
  let config: TimetableConfig = data.wholeCollege ? loadCollegeConfig() : loadCsSchoolConfig();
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

  const row = await prisma.$transaction((tx) => tracked(tx,
    (r: TimetableRow) => ({ timetables: [r.id], withEditors: true }),
    (r: TimetableRow) => ({ actorId: user.id, area: "timetables", action: "create", summary: `Made the draft ${r.name}${basedOnName ? ` as a copy of ${basedOnName}` : ""}`, targetId: r.id }),
    () => tx.timetable.create({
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
        // A new draft is changed only by the person who made it, until the developer lists others.
        editAccess: "LISTED",
        editors: { create: { userId: user.id, addedById: user.id } },
      },
    }),
    {},
  ));

  await recordAudit({
    action: "timetable.create",
    actorUserId: user.id,
    targetType: "timetable",
    targetId: row.id,
    detail: { name: row.name },
  });

  return mapDbToTimetable(row);
}

export async function patchCells(
  prisma: PrismaClient,
  id: string,
  user: { id: string },
  version: number,
  changes: Record<CellKey, Cell>
): Promise<{ version: number; updatedAt: string }> {
  const updatedRow = await changeRow(prisma, id, user.id, async (tx, row) => {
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

    const next = await tx.timetable.update({
      where: { id },
      data: {
        cells: updatedCells as any,
        version: { increment: 1 },
      },
    });
    const n = Object.keys(changes).length;
    return { row: next, out: next, action: "cells", summary: `Changed ${plural(n, "slot")} in ${row.name}`, count: n };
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

/** Setup parts in the words the setup screen uses. */
const CONFIG_WORDS: Record<ConfigKey, string> = {
  streams: "streams", sections: "classes", subjects: "subjects", teachers: "teachers", rooms: "rooms",
  rules: "rules", grid: "periods", batchSubjects: "batches",
};

export async function patchConfig(
  prisma: PrismaClient,
  id: string,
  user: { id: string },
  version: number,
  configPatch: Partial<TimetableConfig>
): Promise<{ version: number; config: TimetableConfig }> {
  const updatedRow = await changeRow(prisma, id, user.id, async (tx, row) => {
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
    // Only the teachers this save changes are looked at: new ones must be on the
    // teacher list, renamed ones carry the name over to it.
    if (configPatch.teachers) await checkTimetableTeachers(configPatch.teachers, currentConfig.teachers ?? []);

    const next = await tx.timetable.update({
      where: { id },
      data: {
        config: nextConfig as any,
        version: { increment: 1 },
      },
    });
    const parts = Object.keys(configPatch).map((k) => CONFIG_WORDS[k as ConfigKey] ?? k);
    return { row: next, out: next, action: "config", summary: `Changed the ${parts.join(", ") || "setup"} of ${row.name}` };
  });

  await recordAudit({
    action: "timetable.config",
    actorUserId: user.id,
    targetType: "timetable",
    targetId: id,
    detail: { keys: Object.keys(configPatch) },
  });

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
  const updatedRow = await changeRow(prisma, id, user.id, async (tx, row) => {
    if (row.stage === TimetableStage.ARCHIVED) {
      throw stageRefused("it can no longer be renamed", "archived");
    }

    const next = await tx.timetable.update({
      where: { id },
      data: {
        name: data.name ?? row.name,
        note: data.note ?? row.note,
      },
    });
    const summary = next.name !== row.name ? `Renamed ${row.name} to ${next.name}` : `Changed the note on ${row.name}`;
    return { row: next, out: next, action: "rename", summary };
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

  const dup = await prisma.$transaction((tx) => tracked(tx,
    (r: TimetableRow) => ({ timetables: [r.id], withEditors: true }),
    (r: TimetableRow) => ({ actorId: user.id, area: "timetables", action: "create", summary: `Made the draft ${r.name} as a copy of ${source.name}`, targetId: r.id }),
    () => tx.timetable.create({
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
        editAccess: "LISTED",
        editors: { create: { userId: user.id, addedById: user.id } },
      },
    }),
    {},
  ));

  await recordAudit({
    action: "timetable.duplicate",
    actorUserId: user.id,
    targetType: "timetable",
    targetId: dup.id,
    detail: { fromId: source.id, name },
  });

  return mapDbToTimetable(dup);
}

/**
 * Brings another timetable's setup into a draft. Rule weights come along only
 * for someone who may change them; anyone else keeps the draft's own rules.
 */
export async function importConfig(
  prisma: PrismaClient,
  id: string,
  sourceId: string,
  user: { id: string },
  opts: { mayChangeRules?: boolean } = {}
): Promise<Timetable> {
  const source = await prisma.timetable.findUnique({ where: { id: sourceId } });
  if (!source) throw new NotFoundError("Timetable", sourceId);

  const updatedRow = await changeRow(prisma, id, user.id, async (tx, target) => {
    const status = mapStageToStatus(target.stage);
    if (!canEditConfig(status)) {
      throw stageRefused("another setup can't be brought into it", status);
    }

    const own = target.config as unknown as TimetableConfig | null;
    const from = source.config as unknown as TimetableConfig;
    await checkTimetableTeachers(from?.teachers ?? [], own?.teachers ?? []);
    const config = opts.mayChangeRules || !own?.rules ? from : { ...from, rules: own.rules };

    const next = await tx.timetable.update({
      where: { id },
      data: {
        config: config as any,
        configFromId: source.id,
        configFromName: source.name,
        version: { increment: 1 },
      },
    });
    return { row: next, out: next, action: "config", summary: `Brought the setup of ${source.name} into ${target.name}` };
  });

  await recordAudit({
    action: "timetable.importConfig",
    actorUserId: user.id,
    targetType: "timetable",
    targetId: id,
    detail: { sourceId: source.id, keptRules: !opts.mayChangeRules },
  });

  return mapDbToTimetable(updatedRow);
}

export async function finalizeTimetable(
  prisma: PrismaClient,
  id: string,
  user: { id: string }
): Promise<Timetable> {
  const updatedRow = await changeRow(prisma, id, user.id, async (tx, row) => {
    const status = mapStageToStatus(row.stage);
    if (!canFinalize(status)) {
      throw stageRefused("it can't be finalized", status);
    }
    const next = await tx.timetable.update({ where: { id }, data: { stage: TimetableStage.FINALIZED } });
    return { row: next, out: next, action: "finalize", summary: `Finalized ${row.name}` };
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
  const updatedRow = await changeRow(prisma, id, user.id, async (tx, row) => {
    const status = mapStageToStatus(row.stage);
    if (!canReopen(status)) {
      throw stageRefused("only a finalized timetable can be reopened", status);
    }
    const next = await tx.timetable.update({ where: { id }, data: { stage: TimetableStage.DRAFT } });
    return { row: next, out: next, action: "reopen", summary: `Reopened ${row.name} as a draft` };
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
  // The classes students point at follow the published timetable.
  await syncCatalog(user.id);

  return mapDbToTimetable(publishedRow);
}

export async function deleteTimetable(
  prisma: PrismaClient,
  id: string,
  user: { id: string }
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "Timetable" WHERE id = ${id} FOR UPDATE`;
    const row = await tx.timetable.findUnique({ where: { id }, select: { id: true, name: true, stage: true, editAccess: true } });
    if (!row) throw new NotFoundError("Timetable", id);
    await assertMayEdit(tx, row, user.id);

    const status = mapStageToStatus(row.stage);
    if (!canDelete(status)) {
      throw stageRefused("it can't be deleted", status);
    }

    // The editor list goes with the draft and comes back with it on undo; past generation runs do not.
    const before = await snapshot(tx, { timetables: [id], withEditors: true });
    await tx.timetable.delete({ where: { id } });
    await recordSnaps(tx, { actorId: user.id, area: "timetables", action: "delete", summary: `Deleted the draft ${row.name}`, targetId: id }, before, NO_ROWS);
  }, { timeout: 20_000 });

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
