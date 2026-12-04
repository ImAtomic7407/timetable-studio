import { Prisma } from "@prisma/client";
import { ANY_TABLE } from "./store.js";

/**
 * Which tables a Prisma call reads or writes, worked out from the call itself
 * and Prisma's own data model, so nobody keeps a hand-written list that can
 * fall behind the schema.
 *
 * A read of `user.findMany({ include: { role: true }, where: { teacherAccount: { … } } })`
 * depends on User, Role and TeacherAccount: every relation named anywhere in the
 * arguments (include, select, where, orderBy, _count) counts. A write counts the
 * same way (nested creates and connects), and a delete also counts every table
 * that points at the deleted one, directly or through others, because the
 * database's ON DELETE CASCADE / SET NULL changes those rows without Prisma
 * saying so. Over-counting only costs a cache miss; under-counting would serve
 * stale data, so every doubt goes towards more.
 */

type Field = { name: string; kind: string; type: string };
type Model = { name: string; fields: Field[] };

const models: Model[] = (Prisma as unknown as { dmmf: { datamodel: { models: Model[] } } }).dmmf.datamodel.models;

/** model name → (relation field name → related model name) */
const relations = new Map<string, Map<string, string>>();
/** model name → models that hold a relation to it */
const pointedAtBy = new Map<string, Set<string>>();
for (const m of models) {
  const rel = new Map<string, string>();
  for (const f of m.fields) {
    if (f.kind !== "object") continue;
    rel.set(f.name, f.type);
    let s = pointedAtBy.get(f.type);
    if (!s) pointedAtBy.set(f.type, (s = new Set()));
    s.add(m.name);
  }
  relations.set(m.name, rel);
}

/** Prisma gives the model as "User"; delegates are "user". Accept either. */
const byLower = new Map(models.map((m) => [m.name.toLowerCase(), m.name]));
const modelName = (model: string) => (relations.has(model) ? model : byLower.get(model.toLowerCase()) ?? model);

export const MODEL_NAMES: readonly string[] = models.map((m) => m.name);

/** Every table named by `model` and the relations reachable through `args`. */
function walk(model: string, args: unknown, into: Set<string>, depth = 0) {
  into.add(model);
  if (depth > 12 || !args || typeof args !== "object") return;
  const rel = relations.get(model);
  if (Array.isArray(args)) {
    for (const a of args) walk(model, a, into, depth + 1);
    return;
  }
  for (const [k, v] of Object.entries(args as Record<string, unknown>)) {
    const target = rel?.get(k);
    if (target) walk(target, v, into, depth + 1);
    else if (v && typeof v === "object" && !(v instanceof Date)) walk(model, v, into, depth + 1);
  }
}

/** Tables a read depends on. */
export function tablesRead(model: string, args: unknown): Set<string> {
  const out = new Set<string>();
  walk(modelName(model), args, out);
  return out;
}

const DELETES = new Set(["delete", "deleteMany"]);

/** Tables a write may have changed (nested writes, and cascades for a delete). */
export function tablesWritten(model: string, operation: string, args: unknown): Set<string> {
  const name = modelName(model);
  const out = new Set<string>();
  walk(name, (args as { data?: unknown; create?: unknown; update?: unknown } | undefined) ?? {}, out);
  if (DELETES.has(operation)) {
    const queue = [...out];
    while (queue.length) {
      const m = queue.pop()!;
      for (const other of pointedAtBy.get(m) ?? []) if (!out.has(other)) { out.add(other); queue.push(other); }
    }
  }
  return out;
}

export const WRITE_OPS = new Set(["create", "createMany", "createManyAndReturn", "update", "updateMany", "updateManyAndReturn", "upsert", "delete", "deleteMany"]);

/** The SQL text of a raw call, whichever way it was made (tagged template, Prisma.sql, or Unsafe string). */
export function sqlText(args: unknown): string {
  if (typeof args === "string") return args;
  if (Array.isArray(args)) return sqlText(args[0]);
  if (args && typeof args === "object") {
    const a = args as { sql?: unknown; strings?: unknown; text?: unknown };
    if (typeof a.sql === "string") return a.sql;
    if (typeof a.text === "string") return a.text;
    if (Array.isArray(a.strings)) return a.strings.join("?");
  }
  return "";
}

/**
 * A raw statement that only reads: a plain SELECT (row locks and advisory locks
 * are SELECTs too). WITH is not trusted: `WITH … UPDATE` writes.
 */
export function rawOnlyReads(args: unknown): boolean {
  return /^\s*(\(\s*)?select\b/i.test(sqlText(args));
}

export { ANY_TABLE };
