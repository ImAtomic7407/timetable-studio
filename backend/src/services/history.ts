import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "../db/client.js";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "./errors.js";
import { assertNoLockout, holderOfRole, holderOfUser, isBelow, type Holder } from "./access.js";
import { recordAudit } from "./audit.js";
import { hashPassword, oneTimePassword } from "../auth/password.js";
import { log } from "../log/logger.js";
import { mapStageToStatus } from "./timetables/repository.js";
import { canDelete, canEditCells, canEditConfig, canFinalize, canReopen } from "./timetables/stages.js";

/**
 * The change history: every change to students, accounts, roles and timetables
 * keeps a copy of the rows it touched as they were before and after, so it can
 * be taken back for 30 days (docs/design-registrar-and-history.md §4).
 *
 * Recording: take a `snapshot` of the rows in scope, make the change, then
 * `record` reads them again in the same transaction and keeps only what
 * differs (for a timetable's week and setup, only the slots and setup parts
 * that differ). Undo is checked and applied in one transaction: each row must
 * still be as the change left it (otherwise the later change is named), the
 * rows are locked, nothing an undo would delete may be pointed at by anything
 * outside the change (attendance, a sign-in, a card), and the actor's own
 * powers are checked again against what the undo would bring back. An undo is
 * itself a change, so it can be undone too.
 *
 * Before and after copies may hold contact details: they are never sent to the
 * browser (the list carries summaries only) and the log hides them.
 */

type Tx = Prisma.TransactionClient;
type Db = Tx | PrismaClient;
type Row = Record<string, unknown>;

export const KEEP_DAYS = 30;
const DAY = 86_400_000;
const UNDO_LOCK = 7302;

export type Area = "students" | "accounts" | "roles" | "timetables";

type Spec = {
  table: string;
  delegate: string;
  key: string[];
  /** Prisma's name for a compound key in `where`. */
  compound?: string;
  /** The columns kept. */
  cols: string[];
  /** The columns compared and put back on an edit; the rest only come back with the whole row. */
  watch: string[];
  /** JSON columns compared part by part (a timetable's slots and setup). */
  split?: string[];
  json?: string[];
  /** Rows in these tables may go with this one when an undo deletes it. */
  ignoreRefs?: string[];
  /** Columns made fresh when the row comes back (never kept). */
  fill?: () => Promise<Row>;
  /** Count up on every change made by an undo. */
  bump?: string;
};

const spec = (s: Omit<Spec, "watch"> & { watch?: string[] }): Spec => ({ ...s, watch: s.watch ?? s.cols.filter((c) => !s.key.includes(c)) });

/** Parents before children: rows come back in this order and go in the reverse. */
const SPECS: Spec[] = [
  spec({ table: "Role", delegate: "role", key: ["id"], cols: ["id", "key", "name", "description", "isSystem", "forKind", "createdAt"], watch: ["key", "name", "description", "forKind"] }),
  spec({ table: "RolePermission", delegate: "rolePermission", key: ["roleId", "permissionKey"], compound: "roleId_permissionKey", cols: ["roleId", "permissionKey"] }),
  spec({ table: "Staff", delegate: "staff", key: ["id"], cols: ["id", "name", "designation", "phone", "email", "status", "leftOn", "createdAt"], watch: ["name", "designation", "phone", "email", "status", "leftOn"] }),
  spec({
    table: "User", delegate: "user", key: ["id"],
    cols: ["id", "username", "name", "kind", "roleId", "isActive", "createdAt"], watch: ["username", "name", "roleId", "isActive"],
    // A sign-in that comes back gets a new one-time password: the old one is never kept here.
    fill: async () => ({ passwordHash: await hashPassword(oneTimePassword()), mustChangePassword: true }),
  }),
  spec({ table: "StaffAccount", delegate: "staffAccount", key: ["userId"], cols: ["userId", "kind", "staffId", "createdAt"], watch: ["staffId"] }),
  spec({ table: "TeacherAccount", delegate: "teacherAccount", key: ["userId"], cols: ["userId", "kind", "teacherId", "createdAt"], watch: ["teacherId"] }),
  spec({
    table: "Student", delegate: "student", key: ["id"],
    cols: ["id", "rollNo", "admissionYear", "serial", "name", "phone", "email", "fatherName", "fatherPhone", "motherPhone", "bloodGroup", "address", "sectionId", "status", "statusOn", "statusReason", "codeIssue", "createdAt"],
    watch: ["rollNo", "name", "phone", "email", "fatherName", "fatherPhone", "motherPhone", "bloodGroup", "address", "sectionId", "status", "statusOn", "statusReason"],
  }),
  spec({ table: "StudentPlacement", delegate: "studentPlacement", key: ["id"], cols: ["id", "studentId", "sectionId", "fromDay", "toDay", "endReason"] }),
  spec({ table: "StudentFieldValue", delegate: "studentFieldValue", key: ["studentId", "fieldId"], compound: "studentId_fieldId", cols: ["studentId", "fieldId", "text", "num", "date", "flag", "choices", "updatedBy"], watch: ["text", "num", "date", "flag", "choices"] }),
  spec({ table: "Membership", delegate: "membership", key: ["id"], cols: ["id", "studentId", "fieldId", "optionId", "state", "note", "requestedAt", "requestedBy", "decidedAt", "decidedBy", "endedOn"] }),
  spec({
    table: "Timetable", delegate: "timetable", key: ["id"],
    cols: ["id", "name", "note", "stage", "cells", "config", "basedOnId", "basedOnName", "configFromId", "configFromName", "lastGeneration", "createdByUserId", "createdByName", "editAccess", "version", "createdAt"],
    watch: ["name", "note", "stage", "cells", "config", "configFromId", "configFromName", "lastGeneration"],
    split: ["cells", "config"], json: ["cells", "config", "lastGeneration"],
    // Past generation runs are not brought back with a deleted draft; the editor list is (when it was kept).
    ignoreRefs: ["GenerationRun", "TimetableEditor"],
    bump: "version",
  }),
  spec({ table: "TimetableEditor", delegate: "timetableEditor", key: ["timetableId", "userId"], compound: "timetableId_userId", cols: ["timetableId", "userId", "addedAt", "addedById"], watch: [] }),
];
const BY_TABLE = new Map(SPECS.map((s, i) => [s.table, { s, i }]));
const specOf = (table: string) => {
  const hit = BY_TABLE.get(table);
  if (!hit) throw new Error(`history: unknown table ${table}`);
  return hit.s;
};

/** Which tables each area may touch: an undo never reaches outside its own area. */
const AREA_TABLES: Record<Area, Set<string>> = {
  students: new Set(["Student", "StudentPlacement", "StudentFieldValue", "Membership", "User"]),
  accounts: new Set(["User", "Staff", "StaffAccount", "TeacherAccount"]),
  roles: new Set(["Role", "RolePermission"]),
  timetables: new Set(["Timetable", "TimetableEditor"]),
};

// ---- Plain copies --------------------------------------------------------------------------

/** A row as JSON (dates as ISO text, numbers with decimals as text), so a kept copy and a fresh read compare alike. */
const plain = <T>(v: T): T => (v === undefined ? (null as T) : JSON.parse(JSON.stringify(v)));

function stable(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  const o = v as Row;
  return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(",")}}`;
}
const same = (a: unknown, b: unknown) => stable(a ?? null) === stable(b ?? null);

const keyOf = (s: Spec, row: Row) => (s.key.length === 1 ? String(row[s.key[0]]) : JSON.stringify(s.key.map((k) => row[k])));
const whereOf = (s: Spec, rowKey: string): Row => {
  if (s.key.length === 1) return { [s.key[0]]: rowKey };
  const parts = JSON.parse(rowKey) as unknown[];
  return { [s.compound!]: Object.fromEntries(s.key.map((k, i) => [k, parts[i]])) };
};
const select = (s: Spec) => Object.fromEntries(s.cols.map((c) => [c, true]));
const delegate = (db: Db, s: Spec) => (db as unknown as Record<string, {
  findMany(a: unknown): Promise<Row[]>; findUnique(a: unknown): Promise<Row | null>;
  create(a: unknown): Promise<unknown>; update(a: unknown): Promise<unknown>; delete(a: unknown): Promise<unknown>;
}>)[s.delegate];

// ---- Snapshots -------------------------------------------------------------------------------

/** What a change may touch. Everything that hangs off these rows (a student's classes, answers and clubs; an account's link) comes too. */
export type Scope = { students?: string[]; users?: string[]; roles?: string[]; timetables?: string[]; withEditors?: boolean };
export type Snap = Map<string, { s: Spec; row: Row }>;

export async function snapshot(db: Db, scope: Scope): Promise<Snap> {
  const out: Snap = new Map();
  const add = (table: string, rows: Row[]) => {
    const s = specOf(table);
    for (const r of rows) {
      const row = plain(r);
      out.set(`${table}\u0000${keyOf(s, row)}`, { s, row });
    }
  };
  const find = (table: string, where: unknown) => delegate(db, specOf(table)).findMany({ where, select: select(specOf(table)) });
  const st = scope.students ?? [];
  if (st.length) {
    const [a, b, c, d, e] = await Promise.all([
      find("Student", { id: { in: st } }),
      find("StudentPlacement", { studentId: { in: st } }),
      find("StudentFieldValue", { studentId: { in: st } }),
      find("Membership", { studentId: { in: st } }),
      // A student's own sign-in follows their name and status.
      find("User", { kind: "STUDENT", studentAccount: { studentId: { in: st } } }),
    ]);
    add("Student", a); add("StudentPlacement", b); add("StudentFieldValue", c); add("Membership", d); add("User", e);
  }
  const us = scope.users ?? [];
  if (us.length) {
    const [a, b, c, d] = await Promise.all([
      find("User", { id: { in: us } }),
      find("StaffAccount", { userId: { in: us } }),
      find("TeacherAccount", { userId: { in: us } }),
      find("Staff", { account: { userId: { in: us } } }),
    ]);
    add("User", a); add("StaffAccount", b); add("TeacherAccount", c); add("Staff", d);
  }
  const rs = scope.roles ?? [];
  if (rs.length) {
    const [a, b] = await Promise.all([find("Role", { id: { in: rs } }), find("RolePermission", { roleId: { in: rs } })]);
    add("Role", a); add("RolePermission", b);
  }
  const ts = scope.timetables ?? [];
  if (ts.length) {
    add("Timetable", await find("Timetable", { id: { in: ts } }));
    if (scope.withEditors) add("TimetableEditor", await find("TimetableEditor", { timetableId: { in: ts } }));
  }
  return out;
}

/** An edit keeps only the columns (and slots / setup parts) that changed. */
type Piece = { cols: Row; parts: Record<string, Row> };
type Item = { table: string; rowKey: string; part: "row" | "edit"; before: Row | Piece | null; after: Row | Piece | null };

function diffRow(s: Spec, a: Row, b: Row): { before: Piece; after: Piece } | null {
  const before: Piece = { cols: {}, parts: {} };
  const after: Piece = { cols: {}, parts: {} };
  let any = false;
  for (const c of s.watch) {
    if (s.split?.includes(c)) {
      const x = (a[c] ?? {}) as Row;
      const y = (b[c] ?? {}) as Row;
      for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
        if (same(x[k], y[k])) continue;
        (before.parts[c] ??= {})[k] = x[k] ?? null;
        (after.parts[c] ??= {})[k] = y[k] ?? null;
        any = true;
      }
    } else if (!same(a[c], b[c])) {
      before.cols[c] = a[c] ?? null;
      after.cols[c] = b[c] ?? null;
      any = true;
    }
  }
  return any ? { before, after } : null;
}

function diff(before: Snap, after: Snap): Item[] {
  const items: Item[] = [];
  for (const k of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(k);
    const b = after.get(k);
    const s = (a ?? b)!.s;
    const rowKey = keyOf(s, (a ?? b)!.row);
    if (!a) items.push({ table: s.table, rowKey, part: "row", before: null, after: b!.row });
    else if (!b) items.push({ table: s.table, rowKey, part: "row", before: a.row, after: null });
    else {
      const d = diffRow(s, a.row, b.row);
      if (d) items.push({ table: s.table, rowKey, part: "edit", ...d });
    }
  }
  return items;
}

export type Meta = { actorId?: string | null; area: Area; action: string; summary: string; count?: number; targetId?: string | null };

async function nameOf(db: Db, id: string) {
  return (await db.user.findUnique({ where: { id }, select: { name: true } }))?.name ?? "Someone";
}

async function writeSet(db: Db, meta: Meta & { actorId: string; undoOfId?: string }, items: Item[]): Promise<string> {
  const id = randomUUID();
  await db.changeSet.create({
    data: {
      id, actorId: meta.actorId, actorName: await nameOf(db, meta.actorId), area: meta.area, action: meta.action,
      summary: meta.summary.slice(0, 300), count: meta.count ?? items.length, targetId: meta.targetId ?? null, undoOfId: meta.undoOfId ?? null,
    },
  });
  const dbNull = (v: unknown) => (v === null ? Prisma.DbNull : (v as Prisma.InputJsonValue));
  for (let i = 0; i < items.length; i += 500) {
    await db.changeItem.createMany({
      data: items.slice(i, i + 500).map((it) => ({ setId: id, table: it.table, rowKey: it.rowKey, part: it.part, before: dbNull(it.before), after: dbNull(it.after) })),
    });
  }
  return id;
}

/**
 * Keep what changed in `scope` since `before` was taken. Call it inside the
 * change's own transaction. Nothing is kept for a change with no actor
 * (scripts, seeding) or one that changed nothing. Returns the change's id.
 */
export async function record(db: Db, meta: Meta, before: Snap, scope: Scope): Promise<string | null> {
  if (!meta.actorId) return null;
  return recordSnaps(db, meta, before, await snapshot(db, scope));
}

/** Two snapshots made by the caller (a timetable row read under its lock, and the row the update returned). */
export async function recordSnaps(db: Db, meta: Meta, before: Snap, after: Snap): Promise<string | null> {
  if (!meta.actorId) return null;
  const items = diff(before, after);
  if (!items.length) return null;
  return writeSet(db, { ...meta, actorId: meta.actorId }, items);
}

/** A snapshot of rows already read (only the kept columns are taken). */
export function snapOf(table: string, rows: object[]): Snap {
  const s = specOf(table);
  const out: Snap = new Map();
  for (const r of rows) {
    const row = plain(Object.fromEntries(s.cols.map((c) => [c, (r as Row)[c] ?? null])));
    out.set(`${table}\u0000${keyOf(s, row)}`, { s, row });
  }
  return out;
}

/** Snapshot, run the change, record it: the usual shape inside a transaction. */
export async function tracked<T>(db: Db, scope: Scope | ((out: T) => Scope), meta: Meta | ((out: T) => Meta), work: () => Promise<T>, beforeScope?: Scope): Promise<T> {
  const first = beforeScope ?? (typeof scope === "function" ? {} : scope);
  const snap = await snapshot(db, first);
  const out = await work();
  await record(db, typeof meta === "function" ? meta(out) : meta, snap, typeof scope === "function" ? scope(out) : scope);
  return out;
}

// ---- Listing -------------------------------------------------------------------------------

export type ChangeRow = {
  id: string; at: Date; actorName: string; area: string; action: string; summary: string; count: number;
  targetId: string | null; undoOfId: string | null; undoneAt: Date | null; undoneByName: string | null; canUndo: boolean;
};

/** Newest first, paged by the last id seen. Summaries only: the kept copies never leave the server. */
export async function listChanges(q: { before?: string; area?: string; limit?: number } = {}): Promise<ChangeRow[]> {
  const limit = Math.min(Math.max(q.limit ?? 50, 1), 200);
  if (q.area && !(q.area in AREA_TABLES)) throw new ValidationError("No such area");
  const rows = await prisma.changeSet.findMany({
    where: q.area ? { area: q.area } : undefined,
    orderBy: [{ at: "desc" }, { id: "desc" }],
    take: limit,
    ...(q.before ? { cursor: { id: q.before }, skip: 1 } : {}),
    select: { id: true, at: true, actorName: true, area: true, action: true, summary: true, count: true, targetId: true, undoOfId: true, undoneAt: true, undoneByName: true },
  });
  const cutoff = Date.now() - KEEP_DAYS * DAY;
  return rows.map((r) => ({ ...r, canUndo: !r.undoneAt && r.at.getTime() > cutoff }));
}

/** Changes older than 30 days are let go. Run every 6 hours from the server start. */
export async function pruneHistory(): Promise<number> {
  const { count } = await prisma.changeSet.deleteMany({ where: { at: { lt: new Date(Date.now() - KEEP_DAYS * DAY) } } });
  return count;
}

export function startHistorySweeps(everyMs = 6 * 60 * 60 * 1000): () => void {
  const run = () => {
    pruneHistory()
      .then((n) => { if (n) log.info("history.prune", `Change history: ${n} change(s) older than ${KEEP_DAYS} days let go`, { n }); })
      .catch((e) => log.error("history.prune_failed", "Letting go of old changes failed", e));
  };
  run();
  const timer = setInterval(run, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}

// ---- Undo ---------------------------------------------------------------------------------

/** `type` is the pointing column's own type (from the catalogue), so a kept value is cast to it: an enum column won't compare with text. */
type Fk = { from: string; cols: { col: string; ref: string; type: string }[] };
let fkCache: Map<string, Fk[]> | null = null;

/** Every foreign key pointing at each table, read once from Postgres itself so a new table is never missed. */
async function foreignKeys(db: Db): Promise<Map<string, Fk[]>> {
  if (fkCache) return fkCache;
  const rows = await db.$queryRaw<{ name: string; from: string; to: string; col: string; ref: string; type: string }[]>`
    SELECT c.conname AS name, fr.relname AS "from", tr.relname AS "to", a.attname AS col, af.attname AS ref,
           format_type(a.atttypid, a.atttypmod) AS type
    FROM pg_constraint c
    JOIN pg_class fr ON fr.oid = c.conrelid
    JOIN pg_class tr ON tr.oid = c.confrelid
    JOIN pg_namespace n ON n.oid = fr.relnamespace AND n.nspname = current_schema()
    CROSS JOIN LATERAL unnest(c.conkey, c.confkey) AS k(con, ref)
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.con
    JOIN pg_attribute af ON af.attrelid = c.confrelid AND af.attnum = k.ref
    WHERE c.contype = 'f'`;
  const byName = new Map<string, { to: string; fk: Fk }>();
  for (const r of rows) {
    const hit = byName.get(r.name) ?? { to: r.to, fk: { from: r.from, cols: [] } };
    hit.fk.cols.push({ col: r.col, ref: r.ref, type: r.type });
    byName.set(r.name, hit);
  }
  const out = new Map<string, Fk[]>();
  for (const { to, fk } of byName.values()) out.set(to, [...out.get(to) ?? [], fk]);
  fkCache = out;
  return out;
}

const q = (ident: string) => `"${ident.replace(/"/g, '""')}"`;

/** What still points at a row would be lost or left dangling by deleting it. */
const HELD_BY: Record<string, string> = {
  StudentAttendance: "has attendance marks",
  StudentAccount: "has a sign-in",
  StudentPhoto: "has a photo",
  StudentPlacement: "has later class changes",
  StudentFieldValue: "has answers given later",
  Membership: "has club requests made later",
  Session: "has been used to sign in",
  QrCredential: "has a QR card",
  User: "is given to accounts",
  Material: "has study material",
  Message: "has messages",
  Notification: "has notifications",
};
const ADVICE: Record<string, string> = {
  Student: "Mark them as left instead",
  User: "Switch the account off instead",
  Role: "Move those accounts to another role first",
};

async function assertNothingPoints(db: Tx, s: Spec, row: Row, what: string) {
  for (const fk of (await foreignKeys(db)).get(s.table) ?? []) {
    if (s.ignoreRefs?.includes(fk.from)) continue;
    if (fk.cols.some((c) => !(c.ref in row))) throw new Error(`history: ${s.table} is pointed at by ${fk.from} on a column not kept`);
    const where = fk.cols.map((c, i) => `${q(c.col)} = $${i + 1}::${c.type}`).join(" AND ");
    const found = await db.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM ${q(fk.from)} WHERE ${where}`, ...fk.cols.map((c) => row[c.ref]));
    if (found[0]?.n) {
      const why = HELD_BY[fk.from] ?? "has other records that point at it";
      throw new ConflictError(`${what} ${why}, so this can't be undone. ${ADVICE[s.table] ?? ""}`.trim());
    }
  }
}

async function lockRow(db: Tx, s: Spec, rowKey: string) {
  const values = s.key.length === 1 ? [rowKey] : (JSON.parse(rowKey) as unknown[]);
  const where = s.key.map((k, i) => `${q(k)} = $${i + 1}`).join(" AND ");
  await db.$queryRawUnsafe(`SELECT 1 FROM ${q(s.table)} WHERE ${where} FOR UPDATE`, ...values);
}

/** A kept value written back: JSON nulls need Prisma's own marker. */
function toData(s: Spec, row: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) out[k] = v === null && s.json?.includes(k) ? Prisma.DbNull : v;
  return out;
}

const WORD: Record<string, string> = {
  Student: "This student", StudentPlacement: "This student's class", StudentFieldValue: "This student's answer", Membership: "This student's club",
  User: "This account", Staff: "This staff member", StaffAccount: "This account", TeacherAccount: "This account",
  Role: "This role", RolePermission: "This role", Timetable: "This timetable", TimetableEditor: "This timetable's editor list",
};
const day = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

/** The row is not as the change left it: name the later change when there is one. */
async function changedSince(db: Tx, set: { id: string; at: Date }, it: Item): Promise<never> {
  const later = await db.changeItem.findFirst({
    where: { table: it.table, rowKey: it.rowKey, setId: { not: set.id }, set: { at: { gte: set.at } } },
    orderBy: { set: { at: "desc" } },
    select: { set: { select: { actorName: true, at: true, summary: true } } },
  });
  const what = WORD[it.table] ?? "Something here";
  if (later) throw new ConflictError(`${what} was changed again by ${later.set.actorName} on ${day(later.set.at)} (“${later.set.summary}”). Undo that first`);
  throw new ConflictError(`${what} has been changed in another way since, so this can't be undone`);
}

/** Whether the row still holds what the change left there. */
function stillAsLeft(s: Spec, now: Row | null, it: Item): boolean {
  if (it.part === "row") {
    if (it.after === null) return now === null;
    if (now === null) return false;
    return s.watch.every((c) => same(now[c], (it.after as Row)[c]));
  }
  if (now === null) return false;
  const after = it.after as Piece;
  for (const [c, v] of Object.entries(after.cols)) if (!same(now[c], v)) return false;
  for (const [c, part] of Object.entries(after.parts)) {
    const cur = (now[c] ?? {}) as Row;
    for (const [k, v] of Object.entries(part)) if (!same(cur[k], v)) return false;
  }
  return true;
}

type Plan = { it: Item; s: Spec; order: number; now: Row | null };

/** Which permissions and which edit rights the actor needs for this change; refuses what they lack. */
async function checkArea(tx: Tx, area: Area, plans: Plan[], actorId: string, actor: Holder) {
  const has = (k: string) => actor.isSystem || actor.keys.has(k);
  const need = (k: string, words: string) => { if (!has(k)) throw new ForbiddenError(`Undoing this needs ${words}`); };
  for (const p of plans) if (!AREA_TABLES[area].has(p.s.table)) throw new ForbiddenError("This change reaches outside its own area and can't be undone here");

  if (area === "students") {
    need("students.manage", "the right to change students");
    need("students.contacts", "the right to see students' contact details");
    for (const p of plans) {
      if (p.s.table !== "User") continue;
      const img = (p.it.after ?? p.it.before) as Row;
      const kind = p.it.part === "row" ? img.kind : p.now?.kind;
      if (kind !== "STUDENT") throw new ForbiddenError("This change touches a staff account and can't be undone from here");
    }
  }
  if (area === "accounts") {
    need("users.manage", "the right to manage accounts");
    if (plans.some((p) => p.s.table === "User" && p.it.rowKey === actorId)) throw new ForbiddenError("You cannot undo a change to your own account");
    await accountsBelow(tx, plans, actor);
  }
  if (area === "roles") {
    need("roles.manage", "the right to manage roles");
    await rolesBelow(tx, plans, actor);
  }
  if (area === "timetables") {
    for (const p of plans) {
      if (p.s.table !== "Timetable") continue;
      // Each kind of change is held to the rule the timetable screens use for it.
      const piece = p.it.part === "edit" ? (p.it.before as Piece) : null;
      const cols = Object.keys(piece?.cols ?? {});
      const touchesCells = Object.keys(piece?.parts.cells ?? {}).length > 0;
      const touchesSetup = Object.keys(piece?.parts.config ?? {}).length > 0 || cols.includes("configFromId");
      const renames = cols.includes("name") || cols.includes("note");
      const stageTo = cols.includes("stage") ? String(piece!.cols.stage) : null;
      if (touchesCells) need("grid.edit", "the right to change the week");
      if (!piece || cols.length || touchesSetup) need("timetable.manage", "the right to work on drafts");
      if ("rules" in (piece?.parts.config ?? {})) need("rules.manage", "the right to change the rules");

      const row = p.now ?? (p.it.before as Row);
      const status = mapStageToStatus(row.stage as never);
      if (p.now) {
        const refuse = (what: string) => { throw new ConflictError(`This timetable is ${status} now, so ${what}`); };
        if (!piece && p.it.before === null && !canDelete(status)) refuse("it can't be taken away");
        if (touchesCells && !canEditCells(status)) refuse("its slots can't be changed");
        if (touchesSetup && !canEditConfig(status)) refuse("its setup can't be changed");
        if (renames && row.stage === "ARCHIVED") refuse("it can no longer be renamed");
        // Only finalize and reopen are kept; publishing is not, so a published one fails "still as left".
        if (stageTo === "DRAFT" && !canReopen(status)) refuse("it can't go back to being a draft");
        if (stageTo === "FINALIZED" && !canFinalize(status)) refuse("it can't be finalized");
      }
      if (!actor.isSystem && row.editAccess === "LISTED") {
        const listed = p.now
          ? !!await tx.timetableEditor.findUnique({ where: { timetableId_userId: { timetableId: p.it.rowKey, userId: actorId } } })
          : plans.some((x) => x.s.table === "TimetableEditor" && (x.it.before as Row | null)?.userId === actorId && (x.it.before as Row).timetableId === p.it.rowKey);
        if (!listed) throw new ForbiddenError("Only the people the developer listed may change this draft");
      }
    }
  }
}

/** Every account touched, as it is now and as the undo would leave it, must be below the actor. */
async function accountsBelow(tx: Tx, plans: Plan[], actor: Holder) {
  const roleIds = new Set<string>();
  for (const p of plans) {
    if (p.s.table !== "User") continue;
    if (p.now?.roleId) roleIds.add(String(p.now.roleId));
    const back = p.it.part === "row" ? (p.it.before as Row | null)?.roleId : (p.it.before as Piece).cols.roleId;
    if (back) roleIds.add(String(back));
  }
  for (const id of roleIds) {
    const h = await holderOfRole(id, tx);
    if (h && !isBelow(h, actor)) throw new ForbiddenError("This change touches an account whose role is not below yours");
  }
}

/** Each role touched must be below the actor before the undo; `rolesStillBelow` checks again after. */
async function rolesBelow(tx: Tx, plans: Plan[], actor: Holder) {
  for (const id of touchedRoles(plans)) {
    const h = await holderOfRole(id, tx);
    if (h && !isBelow(h, actor)) throw new ForbiddenError("This role is not below yours, so you cannot undo changes to it");
  }
}
const touchedRoles = (plans: Plan[]) => new Set(plans.filter((p) => p.s.table === "Role" || p.s.table === "RolePermission")
  .map((p) => (p.s.table === "Role" ? p.it.rowKey : String((JSON.parse(p.it.rowKey) as unknown[])[0]))));

/** Put a kept change back the way it was before. One transaction; refused whole when any part can't be. */
export async function undo(setId: string, actorId: string): Promise<{ id: string; summary: string }> {
  const result = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${UNDO_LOCK}::int)`;
    const set = await tx.changeSet.findUnique({ where: { id: setId }, include: { items: true } });
    if (!set) throw new NotFoundError("Change", setId);
    if (set.undoneAt) throw new ConflictError(`This was already undone by ${set.undoneByName ?? "someone"} on ${day(set.undoneAt)}`);
    if (set.at.getTime() < Date.now() - KEEP_DAYS * DAY) throw new ConflictError(`Changes can be undone for ${KEEP_DAYS} days. This one is older`);
    const area = set.area as Area;
    if (!(area in AREA_TABLES)) throw new ValidationError("This change can't be undone");
    const actor = await holderOfUser(actorId, tx);

    const items: Item[] = set.items.map((i) => ({ table: i.table, rowKey: i.rowKey, part: i.part as Item["part"], before: i.before as Item["before"], after: i.after as Item["after"] }));
    // Lock every row first, in one fixed order, then read it.
    const plans: Plan[] = [];
    const sorted = [...items].sort((a, b) => BY_TABLE.get(a.table)!.i - BY_TABLE.get(b.table)!.i || (a.rowKey < b.rowKey ? -1 : 1));
    for (const it of sorted) {
      const s = specOf(it.table);
      await lockRow(tx, s, it.rowKey);
      const now = await delegate(tx, s).findUnique({ where: whereOf(s, it.rowKey), select: select(s) });
      plans.push({ it, s, order: BY_TABLE.get(it.table)!.i, now: now ? plain(now) : null });
    }
    await checkArea(tx, area, plans, actorId, actor);
    for (const p of plans) if (!stillAsLeft(p.s, p.now, p.it)) await changedSince(tx, set, p.it);

    // Bring back what was taken away (parents first), put edits back, then take away what was added (children first).
    const back = plans.filter((p) => p.it.part === "row" && p.it.after === null);
    const edits = plans.filter((p) => p.it.part === "edit");
    const away = plans.filter((p) => p.it.part === "row" && p.it.before === null).reverse();
    for (const p of back) {
      const data = toData(p.s, { ...(p.it.before as Row), ...(p.s.fill ? await p.s.fill() : {}) });
      await delegate(tx, p.s).create({ data });
    }
    for (const p of edits) {
      const b = p.it.before as Piece;
      const data: Row = toData(p.s, { ...b.cols });
      for (const [c, part] of Object.entries(b.parts)) {
        const cur = { ...((p.now![c] ?? {}) as Row) };
        for (const [k, v] of Object.entries(part)) { if (v === null) delete cur[k]; else cur[k] = v; }
        data[c] = cur;
      }
      if (p.s.bump) data[p.s.bump] = { increment: 1 };
      await delegate(tx, p.s).update({ where: whereOf(p.s, p.it.rowKey), data });
    }
    for (const p of away) {
      await assertNothingPoints(tx, p.s, p.now!, WORD[p.s.table] ?? "This");
      await delegate(tx, p.s).delete({ where: whereOf(p.s, p.it.rowKey) });
    }

    // What the undo leaves must still sit below the actor (accounts: both roles were checked above),
    // and someone must still be able to manage access.
    if (area === "accounts") await assertNoLockout(tx);
    if (area === "roles") {
      for (const id of touchedRoles(plans)) {
        const h = await holderOfRole(id, tx);
        if (h && !isBelow(h, actor)) throw new ForbiddenError("Undoing this would make a role as strong as yours or stronger");
      }
      await assertNoLockout(tx);
    }

    const reverse: Item[] = items.map((it) => ({ ...it, before: it.after, after: it.before }));
    const summary = `Undid: ${set.summary}`;
    const id = await writeSet(tx, { actorId, area, action: "undo", summary, count: set.count, targetId: set.targetId, undoOfId: set.id }, reverse);
    await tx.changeSet.update({ where: { id: set.id }, data: { undoneAt: new Date(), undoneById: actorId, undoneByName: await nameOf(tx, actorId) } });
    return { id, summary, area };
  }, { timeout: 60_000 }).catch((e) => {
    if (e instanceof Prisma.PrismaClientKnownRequestError) {
      if (e.code === "P2002") throw new ConflictError("Something with the same name or number has been made since, so this can't be undone");
      if (e.code === "P2003") throw new ConflictError("Something this pointed at is gone now, so this can't be undone");
    }
    throw e;
  });
  await recordAudit({ action: "history.undo", actorUserId: actorId, targetType: "change", targetId: setId, detail: { area: result.area, undo: result.id } });
  return { id: result.id, summary: result.summary };
}
