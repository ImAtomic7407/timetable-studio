import { DEFAULT_RULES, ruleIsSpecial } from "../../../domain/rules";
import { RULE_KEY_BY_ID, RULE_WALL, type Rule } from "../../../domain/types";

/**
 * The one place the app's rule ids and the backend's catalog keys meet.
 *
 * The two vocabularies grew apart on purpose. The backend catalog was written
 * from the solver's side — one key per constraint the CP-SAT model knows how to
 * add — and reads `teacher_clash`, `subject_weekly_quota`, `max_consecutive`.
 * The app's rule book was written from the registrar's side and reads
 * `teacher-clash`, `required-classes`, `teacher-breaks`. Ten of the sixteen line
 * up with a solver key that means the same thing; the other six describe checks
 * the solver list never had, and they were given catalog rows of their own
 * rather than being aliased onto a near-miss.
 *
 * Nothing outside this file knows either spelling of the other side. The app
 * keeps its ids, the backend keeps its keys, and every crossing goes through
 * `KEY_BY_ID` / `ID_BY_KEY`.
 *
 * Names and descriptions are NOT carried over the wire. The backend catalog has
 * a `description` aimed at whoever implements the solver ("Penalize every
 * theory-type slot beyond the first per (section, subject, day)"); the app's
 * wording is aimed at a registrar. The backend owns the *setting* — weight, note
 * and params — and the app owns how the rule is described. So a rule arrives as
 * the app's own DEFAULT_RULES entry with the stored setting laid over it.
 */

/**
 * App rule id → backend ConstraintRule.key, for every rule in the book. The table
 * itself lives in the shared core so the server crosses the same bridge. Ten of
 * the rules line up with a solver key that means the same thing; the rest were
 * given catalog rows of their own rather than being aliased onto a near-miss —
 * `teacher_assigned` is about a slot with nobody in it, not one teacher in two
 * places, and `teacher_load_fairness` compares teachers with each other while
 * `teacher_day_balance` compares one teacher's own days.
 */
export const KEY_BY_ID: Record<string, string> = RULE_KEY_BY_ID;

/** Backend key → app rule id. Built from the table above so the two cannot drift. */
export const ID_BY_KEY: Record<string, string> = Object.fromEntries(
  Object.entries(KEY_BY_ID).map(([id, key]) => [key, id]),
);

export const keyForRuleId = (id: string): string | undefined => KEY_BY_ID[id];
export const ruleIdForKey = (key: string): string | undefined => ID_BY_KEY[key];

/**
 * What the backend hands back for one catalog rule. `weight`, `isHard`, `params`
 * and `notes` are all null until a GLOBAL ConstraintConfig row has been written
 * for it — an untouched rule, not a rule set to nothing.
 */
export type BackendRuleDTO = {
  key: string;
  description: string;
  isHardByDefault: boolean;
  defaultWeight: number | null;
  isHard: boolean | null;
  weight: number | null;
  params: Record<string, number> | null;
  notes: string | null;
  /** Null until set: the app's default for the rule applies. */
  special: boolean | null;
};

export type BackendRuleWriteBody = {
  weight: number;
  notes: string;
  params: Record<string, number>;
  special: boolean;
};

/**
 * Hard or soft is derived, never sent. The backend derives it the same way from
 * the same constant; this copy exists so the app can say what it expects without
 * asking the server first.
 */
export const isHardFor = (weight: number): boolean => weight >= RULE_WALL;

const DEFAULT_BY_ID = new Map(DEFAULT_RULES.map((r) => [r.id, r] as const));

/**
 * One backend row, as the app's rule.
 *
 * Returns undefined for a catalog key the app has no rule for — the backend
 * catalog is the solver's full list and is larger than the rule book; those rows
 * are simply not this page's business.
 */
export function toAppRule(dto: BackendRuleDTO): Rule | undefined {
  const id = ruleIdForKey(dto.key);
  if (!id) return undefined;
  const base = DEFAULT_BY_ID.get(id);
  if (!base) return undefined;
  return {
    id,
    name: base.name,
    description: base.description,
    // A stored 0 is a rule deliberately switched off, so `??` and not `||`.
    weight: dto.weight ?? dto.defaultWeight ?? base.weight,
    params: dto.params && Object.keys(dto.params).length > 0 ? { ...dto.params } : { ...base.params },
    note: dto.notes ?? base.note,
    special: dto.special ?? base.special ?? false,
  };
}

/**
 * The whole book: every app rule, in DEFAULT_RULES order, carrying whatever the
 * backend holds for it. A rule the backend has no catalog row for keeps its
 * built-in defaults rather than vanishing from the page — an incomplete seed
 * should not make a rule disappear from the manager.
 */
export function toAppRules(dtos: BackendRuleDTO[]): Rule[] {
  const byId = new Map<string, Rule>();
  for (const dto of dtos) {
    const rule = toAppRule(dto);
    if (rule) byId.set(rule.id, rule);
  }
  return DEFAULT_RULES.map((base) => byId.get(base.id) ?? { ...base, params: { ...base.params } });
}

/** One rule, as the body of a PUT. Weight is clamped to the range the API takes. */
export function toWriteBody(rule: Rule): BackendRuleWriteBody {
  const weight = Math.max(0, Math.min(RULE_WALL, Math.round(rule.weight)));
  return { weight, notes: rule.note ?? "", params: { ...(rule.params ?? {}) }, special: ruleIsSpecial(rule) };
}
