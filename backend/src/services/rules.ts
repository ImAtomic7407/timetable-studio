import { prisma } from "../db/client.js";
import { NotFoundError, mapPrismaError } from "./errors.js";
import { Prisma, type ConstraintConfig, type ConstraintRule } from "@prisma/client";

/**
 * The GLOBAL rule book — the college's current default weight, note and params
 * for every rule in the catalog.
 *
 * Two tables, two jobs:
 *   ConstraintRule   the catalog (layer 1). Owned by the seed, read-only here.
 *   ConstraintConfig the active setting (layer 2). A GLOBAL row is "what this
 *                    college currently wants"; scoped rows (TEACHER/SUBJECT/...)
 *                    are a later slice and are never touched by this service.
 *
 * A rule with no GLOBAL row yet has never been edited — its entry reports null
 * weight/notes/params and the caller falls back to the catalog default. Writing
 * one creates the row; there is no delete, because "unset" is expressed by
 * writing the default weight back.
 *
 * `isHard` on ConstraintConfig is required and is NOT independently editable:
 * it is derived from the weight, so the two can never contradict each other.
 * A rule at full weight is a wall; anything below it is a preference the solver
 * may trade away. Weight 0 means the rule is switched off entirely — there is
 * no separate enabled flag.
 */

/** Full weight. At or above this a rule is a wall, not a preference. */
export const RULE_WALL = 100;

/** The one place hardness is decided from a weight. */
export const isHardFor = (weight: number): boolean => weight >= RULE_WALL;

export type RuleBookEntry = {
  key: string;
  description: string;
  isHardByDefault: boolean;
  defaultWeight: number | null;
  /** null on all four when this rule has no GLOBAL config row yet. */
  isHard: boolean | null;
  weight: number | null;
  params: Record<string, number> | null;
  notes: string | null;
  /** Breaks shown in their own colour. Null until set: the app's default applies. */
  special: boolean | null;
};

export type RuleConfigWrite = {
  weight: number;
  notes?: string | null;
  params?: Record<string, number> | null;
  /** Left out = keep what is saved. */
  special?: boolean;
};

/** Prisma hands Json back as `unknown`; the write side guarantees the shape. */
function readParams(value: ConstraintConfig["params"]): Record<string, number> | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object" || Array.isArray(value)) return null;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === "number") out[k] = v;
  }
  return out;
}

function toEntry(rule: ConstraintRule, config: ConstraintConfig | null): RuleBookEntry {
  return {
    key: rule.key,
    description: rule.description,
    isHardByDefault: rule.isHardByDefault,
    defaultWeight: rule.defaultWeight,
    isHard: config ? config.isHard : null,
    weight: config ? config.weight : null,
    params: config ? readParams(config.params) : null,
    notes: config ? config.notes : null,
    special: config ? config.special : null,
  };
}

/** Every catalog rule, each with its GLOBAL setting when one has been saved. */
export async function listRuleBook(): Promise<RuleBookEntry[]> {
  const rules = await prisma.constraintRule.findMany({ orderBy: { key: "asc" } });
  const configs = await prisma.constraintConfig.findMany({
    where: { scope: "GLOBAL", scopeId: null },
  });
  const byRuleId = new Map(configs.map((c) => [c.ruleId, c] as const));
  return rules.map((r) => toEntry(r, byRuleId.get(r.id) ?? null));
}

export async function getRuleBookEntry(key: string): Promise<RuleBookEntry> {
  const rule = await prisma.constraintRule.findUnique({ where: { key } });
  if (!rule) throw new NotFoundError("ConstraintRule", key);
  const config = await prisma.constraintConfig.findFirst({
    where: { ruleId: rule.id, scope: "GLOBAL", scopeId: null },
  });
  return toEntry(rule, config);
}

/**
 * Save this college's setting for one rule.
 *
 * ConstraintConfig has an index on (ruleId, scope, scopeId) but no unique
 * constraint — Prisma's `upsert` needs one, so this reads then writes. Two
 * simultaneous saves of the same rule could in principle both miss and create
 * two GLOBAL rows; `listRuleBook` would then take whichever came back first.
 * One registrar editing one rule book at a time makes that theoretical, and the
 * honest fix is a unique constraint, which is a migration this slice does not
 * take.
 */
export async function setRuleBookEntry(key: string, input: RuleConfigWrite): Promise<RuleBookEntry> {
  const rule = await prisma.constraintRule.findUnique({ where: { key } });
  if (!rule) throw new NotFoundError("ConstraintRule", key);

  const existing = await prisma.constraintConfig.findFirst({
    where: { ruleId: rule.id, scope: "GLOBAL", scopeId: null },
  });

  const data = {
    isHard: isHardFor(input.weight),
    weight: input.weight,
    params: input.params ?? {},
    notes: input.notes ?? null,
    ...(input.special === undefined ? {} : { special: input.special }),
  };

  try {
    const saved = existing
      ? await prisma.constraintConfig.update({ where: { id: existing.id }, data })
      : await createOrUpdateGlobal(rule.id, data);
    return toEntry(rule, saved);
  } catch (e) {
    mapPrismaError(e);
  }
}

/**
 * First save of a rule's college-wide setting. The database keeps one such row per rule
 * (`ConstraintConfig_global_key`); if someone else saved it at the same moment, the later
 * save simply updates that row.
 */
async function createOrUpdateGlobal(ruleId: string, data: { isHard: boolean; weight: number; params: Prisma.InputJsonValue; notes: string | null; special?: boolean }) {
  try {
    return await prisma.constraintConfig.create({ data: { ruleId, scope: "GLOBAL", scopeId: null, ...data } });
  } catch (e) {
    if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
    const row = await prisma.constraintConfig.findFirstOrThrow({ where: { ruleId, scope: "GLOBAL", scopeId: null } });
    return prisma.constraintConfig.update({ where: { id: row.id }, data });
  }
}
