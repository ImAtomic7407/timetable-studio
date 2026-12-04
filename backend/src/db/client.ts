import type { PrismaClient } from "@prisma/client";
import { newPrismaClient } from "./connect.js";
import { currentScope, describeError, emit, newId, shape } from "../log/logger.js";
import { noteRawRead, noteRead, noteWrite } from "../cache/index.js";
import { rawOnlyReads, tablesRead, tablesWritten } from "../cache/tables.js";

/**
 * One PrismaClient for the process. PrismaClient reads DATABASE_URL at
 * construction, so whatever set it (a .env loaded in index.ts, or the
 * embedded-Postgres wrapper around the test run) must have run first.
 *
 * Every query goes through the log (ev `db`): which table, which operation,
 * what it was asked (where / data, secrets hidden) and what came back (row
 * count and ids). It is logged under the span that made it, so the log shows
 * which service function read or wrote which rows for which request.
 */
const base = newPrismaClient();

const WRITES = new Set(["create", "createMany", "createManyAndReturn", "update", "updateMany", "updateManyAndReturn", "upsert", "delete", "deleteMany"]);

/** What a query was asked, without the parts that only shape the answer. */
function askedFor(args: Record<string, unknown> | undefined) {
  if (!args) return undefined;
  const { where, data, create, update, take, skip, cursor, distinct, by } = args;
  return shape({ where, data, create, update, take, skip, cursor, distinct, by });
}

const idOf = (row: unknown) =>
  row && typeof row === "object" && "id" in row ? (row as { id: unknown }).id : undefined;

/** What came back, as a count and the ids — enough to follow the data without copying it. */
function answered(result: unknown) {
  if (Array.isArray(result)) {
    const ids = result.slice(0, 10).map(idOf).filter((v) => v !== undefined);
    return { rows: result.length, ...(ids.length ? { ids } : {}) };
  }
  if (result === null || result === undefined) return { rows: 0 };
  if (typeof result === "number") return { value: result };
  if (typeof result === "object") {
    if ("count" in result && Object.keys(result).length === 1) return { count: (result as { count: unknown }).count };
    const id = idOf(result);
    if (id !== undefined) return { rows: 1, id };
    // Totals (_count, _sum, ...) are numbers worth seeing; any other row without an id is named
    // by its fields only, so a student's or teacher's details never reach the log this way.
    const keys = Object.keys(result);
    return keys.every((k) => k.startsWith("_")) ? { value: shape(result) } : { rows: 1, fields: keys.slice(0, 20) };
  }
  return { value: result };
}

/** Every signed-in request touches its session's "last seen" time — a write, but not news. */
function isSeenStamp(table: string, operation: string, args: unknown) {
  const data = (args as { data?: Record<string, unknown> } | undefined)?.data;
  return table === "Session" && operation === "update" && !!data && Object.keys(data).every((k) => k === "lastSeenAt");
}

/**
 * Tell the read cache (cache/index.ts) what this query touched: a read inside a
 * cached load makes it depend on those tables; a write clears them. A session's
 * "last seen" stamp is left out: nothing cached reads it, and it happens on
 * every request.
 */
function tellCache(model: string | undefined, operation: string, args: unknown) {
  if (!model) {
    if (!operation.startsWith("$queryRaw") && !operation.startsWith("$executeRaw")) return;
    if (rawOnlyReads(args)) noteRawRead();
    else noteWrite("all", currentScope().request);
    return;
  }
  if (WRITES.has(operation)) {
    if (!isSeenStamp(model, operation, args)) noteWrite(tablesWritten(model, operation, args), currentScope().request);
  } else noteRead(tablesRead(model, args));
}

const extended = base.$extends({
  name: "system-log",
  query: {
    // Top-level, so raw SQL ($queryRaw, $executeRaw) is logged as well as model calls.
    async $allOperations({ model, operation, args, query }) {
      const span = newId(4);
      const table = model ?? "sql";
      const started = performance.now();
      const lvl = WRITES.has(operation) && !isSeenStamp(table, operation, args) ? "info" : "debug";
      try {
        const result = await query(args);
        tellCache(model, operation, args);
        const ms = Math.round((performance.now() - started) * 10) / 10;
        const out = answered(result);
        const n = "rows" in out ? `${out.rows} row${out.rows === 1 ? "" : "s"}` : "count" in out ? `${out.count} row(s)` : "done";
        emit({
          lvl, ev: "db", span, model: table, op: operation, ms,
          msg: `${table}.${operation} → ${n} in ${ms} ms`,
          data: { asked: askedFor(args as Record<string, unknown>), got: out },
        });
        return result;
      } catch (err) {
        const ms = Math.round((performance.now() - started) * 10) / 10;
        const e = describeError(err);
        emit({
          lvl: "error", ev: "db.fail", span, model: table, op: operation, ms,
          msg: `${table}.${operation} failed after ${ms} ms: ${e.message.split("\n").filter(Boolean).pop()}`,
          data: { asked: askedFor(args as Record<string, unknown>) },
          err: e,
        });
        throw err;
      }
    },
  },
});

/**
 * Typed as the plain client: the extension adds no methods, only the logging,
 * and every service and test is written against `PrismaClient`.
 */
export const prisma = extended as unknown as PrismaClient;

export type { PrismaClient };
