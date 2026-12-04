import { Prisma, type FieldKind } from "@prisma/client";
import {
  checkRules, cleanValue, FIELD_KIND_WORDS, FIELD_LIMITS, fitsRules, HEADING_KINDS, OPTION_KINDS, SEARCH_KINDS,
  type CleanContext, type FieldDef, type FieldRules, type StoredValue,
} from "@core";
import { prisma } from "../db/client.js";
import { recordAudit } from "./audit.js";
import { ConflictError, NotFoundError, ValidationError } from "./errors.js";
import { DETAIL_KEYS, type DetailKey } from "./studentDetails.js";

/**
 * The fields staff add to every student (see docs/design-student-fields.md).
 *
 * A field is a definition (label, kind, rules, where it shows); its answers are
 * `StudentFieldValue` rows, typed per kind, and a club's answers are
 * `Membership` rows (memberships.ts). What each kind accepts is decided only by
 * @core studentFields.ts. The six built-in contact details have a field row
 * each but keep their values in the Student columns: they can be ordered, shown
 * in the list and made a must, nothing else.
 *
 * A field that ever held an answer is archived, never deleted, and its kind
 * never changes once it holds one. Labels and option labels are unique (in any
 * case) among those still in use, kept by partial indexes in the migration.
 * `version` turns a stale settings edit into a 409.
 */

export type OptionOut = { id: string; label: string; order: number; capacity: number | null; archived: boolean };
export type FieldOut = {
  id: string;
  /** "phone", "email", "fatherPhone", "motherPhone", "bloodGroup", "address" for the built-in details; null for a field staff added. */
  builtIn: DetailKey | null;
  label: string;
  kind: FieldKind;
  rules: FieldRules;
  order: number;
  showInList: boolean;
  inHeading: boolean;
  searchable: boolean;
  required: boolean;
  private: boolean;
  /** On the student's own card in their app. Never the date of birth. */
  onCard: boolean;
  archived: boolean;
  version: number;
  options: OptionOut[];
};

const withOptions = { options: { orderBy: [{ order: "asc" }, { id: "asc" }] } } as const satisfies Prisma.StudentFieldInclude;
export type FieldRow = Prisma.StudentFieldGetPayload<{ include: typeof withOptions }>;

export function toFieldOut(r: FieldRow): FieldOut {
  return {
    id: r.id,
    builtIn: (r.builtIn as DetailKey | null) ?? null,
    label: r.label,
    kind: r.kind,
    rules: (r.rules ?? {}) as FieldRules,
    order: r.order,
    showInList: r.showInList,
    inHeading: r.inHeading,
    searchable: r.searchable,
    required: r.required,
    private: r.private,
    onCard: r.onCard,
    archived: Boolean(r.archivedAt),
    version: r.version,
    options: r.options.map((o) => ({ id: o.id, label: o.label, order: o.order, capacity: o.capacity, archived: Boolean(o.archivedAt) })),
  };
}

/** What @core needs to clean or show a value of this field. */
export const asDef = (f: FieldOut): FieldDef => ({ label: f.label, kind: f.kind, rules: f.rules, options: f.options });

// ---- Values: one column per kind -------------------------------------------------------

type ValueColumns = { text: string | null; num: Prisma.Decimal | null; date: Date | null; flag: boolean | null; choices: string[] };

/** A value row as the stored form the app sees: bare text, a number, "2027-03-05", yes/no, option ids. */
export function storedOf(kind: FieldKind, v: ValueColumns): StoredValue | null {
  switch (kind) {
    case "NUMBER": return v.num === null ? null : Number(v.num);
    case "DATE": return v.date ? v.date.toISOString().slice(0, 10) : null;
    case "YES_NO": return v.flag;
    case "CHOICE": return v.choices.length ? v.choices : null;
    case "MEMBERSHIP": return null;
    default: return v.text;
  }
}

/** The columns that hold a cleaned value of this kind. */
export function columnsOf(kind: FieldKind, value: StoredValue): Omit<ValueColumns, "num"> & { num: number | null } {
  const empty = { text: null, num: null, date: null, flag: null, choices: [] as string[] };
  switch (kind) {
    case "NUMBER": return { ...empty, num: value as number };
    case "DATE": return { ...empty, date: new Date(`${value as string}T00:00:00.000Z`) };
    case "YES_NO": return { ...empty, flag: value as boolean };
    case "CHOICE": return { ...empty, choices: value as string[] };
    default: return { ...empty, text: value as string };
  }
}

const sameValue = (a: StoredValue | null | undefined, b: StoredValue | null | undefined) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
export { sameValue };

/** What staff send for a field: text, a number, yes/no, option ids; null clears it. */
export type FieldsIn = Record<string, string | number | boolean | string[] | null>;

/**
 * Check the `fields` sent with a student. Keys are field ids (`byLabel`: an
 * imported sheet's column headings may be labels too). Built-in details come
 * back as `details` for the existing column cleaning; every other answer is
 * cleaned by @core. Throws the plain sentence of the first problem.
 */
export function cleanFieldsIn(
  fields: FieldOut[],
  input: FieldsIn,
  ctx: { today: string; held?: Map<string, StoredValue | null>; byLabel?: boolean },
): { details: Partial<Record<DetailKey, string | null>>; values: Map<string, StoredValue | null> } {
  const details: Partial<Record<DetailKey, string | null>> = {};
  const values = new Map<string, StoredValue | null>();
  for (const [key, raw] of Object.entries(input)) {
    if (raw === undefined) continue;
    const f = fields.find((x) => x.id === key) ?? (ctx.byLabel ? fields.find((x) => !x.archived && x.label.toLowerCase() === key.trim().toLowerCase()) : undefined);
    if (!f) {
      if (ctx.byLabel) throw new ValidationError(`There is no student field called "${key}"`);
      throw new NotFoundError("Field", key);
    }
    if (f.archived) throw new ValidationError(`${f.label} is no longer in use`);
    if (f.builtIn) {
      if (Array.isArray(raw) || typeof raw === "boolean") throw new ValidationError(`${f.label} must be text`);
      details[f.builtIn] = raw === null ? null : String(raw);
      continue;
    }
    const c = cleanValue(asDef(f), raw, { today: ctx.today, held: ctx.held?.get(f.id) } satisfies CleanContext);
    if ("error" in c) throw new ValidationError(c.error);
    values.set(f.id, c.value);
  }
  return { details, values };
}

// ---- Reading -----------------------------------------------------------------------------

/** Every field still in use, in settings order (built-ins included). A handful of rows. */
export async function activeFields(): Promise<FieldOut[]> {
  const rows = await prisma.studentField.findMany({ where: { archivedAt: null }, include: withOptions, orderBy: [{ order: "asc" }, { id: "asc" }] });
  return rows.map(toFieldOut);
}

/** The fields in use, or (`archived`) the archived ones. Private fields are listed for everyone: only their values are private. */
export async function list(opts: { archived?: boolean } = {}): Promise<FieldOut[]> {
  if (!opts.archived) return activeFields();
  const rows = await prisma.studentField.findMany({ where: { archivedAt: { not: null } }, include: withOptions, orderBy: [{ archivedAt: "desc" }, { id: "asc" }] });
  return rows.map(toFieldOut);
}

async function row(id: string): Promise<FieldRow> {
  const r = await prisma.studentField.findUnique({ where: { id }, include: withOptions });
  if (!r) throw new NotFoundError("Field", id);
  return r;
}

export async function get(id: string): Promise<FieldOut> {
  return toFieldOut(await row(id));
}

export type FieldUsage = {
  /** Current students with an answer (a club: with an open request or membership). */
  filled: number;
  /** Current students in all, so the page can say "120 without a value". */
  students: number;
  /** Current students whose answer no longer fits the rules as they are now. */
  misfits: number;
  /** Per option: students holding it (a choice) or confirmed members (a club). */
  perOption: Record<string, number>;
  /** A club: requests waiting for confirmation, per option. */
  waiting: Record<string, number>;
};

const current = { status: "ACTIVE" } as const;

async function misfitCount(f: FieldOut): Promise<number> {
  if (f.builtIn || f.kind === "MEMBERSHIP" || f.kind === "YES_NO") return 0;
  const def = asDef(f);
  const rows = await prisma.studentFieldValue.findMany({
    where: { fieldId: f.id, student: current },
    select: { text: true, num: true, date: true, flag: true, choices: true },
  });
  return rows.filter((v) => !fitsRules(def, storedOf(f.kind, v))).length;
}

/** How a field is used: what the settings table shows, and what a tighter rule would leave behind. */
export async function usage(id: string): Promise<FieldUsage> {
  const f = await get(id);
  const students = await prisma.student.count({ where: current });
  const perOption: Record<string, number> = {};
  const waiting: Record<string, number> = {};
  let filled: number;
  if (f.builtIn) {
    filled = await prisma.student.count({ where: { ...current, [f.builtIn]: { not: null } } });
  } else if (f.kind === "MEMBERSHIP") {
    const groups = await prisma.membership.groupBy({ by: ["optionId", "state"], where: { fieldId: id, state: { in: ["REQUESTED", "CONFIRMED"] }, student: current }, _count: { _all: true } });
    for (const g of groups) (g.state === "CONFIRMED" ? perOption : waiting)[g.optionId] = g._count._all;
    filled = (await prisma.membership.findMany({ where: { fieldId: id, state: { in: ["REQUESTED", "CONFIRMED"] }, student: current }, distinct: ["studentId"], select: { studentId: true } })).length;
  } else {
    filled = await prisma.studentFieldValue.count({ where: { fieldId: id, student: current } });
    if (f.kind === "CHOICE") {
      const rows = await prisma.$queryRaw<{ id: string; n: number }[]>`
        SELECT unnest(v."choices") AS id, COUNT(*)::int AS n
        FROM "StudentFieldValue" v JOIN "Student" s ON s."id" = v."studentId"
        WHERE v."fieldId" = ${id} AND s."status" = 'ACTIVE'
        GROUP BY 1`;
      for (const r of rows) perOption[r.id] = r.n;
    }
  }
  return { filled, students, misfits: await misfitCount(f), perOption, waiting };
}

/** Does anything hold an answer for this field (any student, any state)? */
async function holdsAnswers(id: string): Promise<boolean> {
  const [v, m] = await Promise.all([
    prisma.studentFieldValue.findFirst({ where: { fieldId: id }, select: { fieldId: true } }),
    prisma.membership.findFirst({ where: { fieldId: id }, select: { id: true } }),
  ]);
  return Boolean(v || m);
}

// ---- Checking settings -------------------------------------------------------------------

function cleanLabel(raw: unknown, what = "The name"): string {
  const label = String(raw ?? "").trim().replace(/\s+/g, " ");
  if (!label) throw new ValidationError(`${what} is needed`);
  if (label.length > FIELD_LIMITS.label) throw new ValidationError(`${what} is too long (${FIELD_LIMITS.label} letters at most)`);
  return label;
}

function cleanCapacity(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1 || raw > 100_000) throw new ValidationError("The number of places must be a whole number from 1");
  return raw;
}

function rulesFor(kind: FieldKind, rules: unknown): FieldRules {
  const c = checkRules(kind, rules);
  if ("error" in c) throw new ValidationError(c.error);
  return c.value;
}

type Flags = Pick<FieldOut, "showInList" | "inHeading" | "searchable" | "required" | "private" | "onCard">;

/** The switches must fit the kind. */
function checkFlags(kind: FieldKind, f: Flags) {
  if (f.inHeading && !HEADING_KINDS.includes(kind)) throw new ValidationError("A filter in the column heading is only for Choice, Yes / no and Club fields");
  if (f.searchable && !SEARCH_KINDS.includes(kind)) throw new ValidationError("Only Text, Phone and Email fields can be searched");
  if (f.required && kind === "MEMBERSHIP") throw new ValidationError("A club cannot be made a must");
}

/** A new phone asks for the date of birth (birthCheck.ts), so it is never shown on the student's card. */
function checkCard(builtIn: string | null, onCard: boolean) {
  if (onCard && builtIn === "dateOfBirth") throw new ValidationError("The date of birth cannot go on the student's card: a new phone asks for it");
}

async function checkListColumns(exceptId: string | null) {
  const n = await prisma.studentField.count({ where: { archivedAt: null, showInList: true, ...(exceptId ? { id: { not: exceptId } } : {}) } });
  if (n >= FIELD_LIMITS.listColumns) throw new ValidationError(`At most ${FIELD_LIMITS.listColumns} fields show in the list. Take one off first`);
}

async function checkFieldCount() {
  const n = await prisma.studentField.count({ where: { archivedAt: null } });
  if (n >= FIELD_LIMITS.activeFields) throw new ValidationError(`At most ${FIELD_LIMITS.activeFields} fields can be in use. Archive one first`);
}

function isUniqueClash(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

const stale = () => new ConflictError("Someone changed this field just now. Reload and try again");

// ---- Writing fields ----------------------------------------------------------------------

export type FieldInput = {
  label: string;
  kind: FieldKind;
  rules?: unknown;
  showInList?: boolean;
  inHeading?: boolean;
  searchable?: boolean;
  required?: boolean;
  private?: boolean;
  onCard?: boolean;
  /** Choices and clubs: the answers on offer, in order. */
  options?: { label: string; capacity?: number | null }[];
};

export async function create(actorUserId: string, input: FieldInput): Promise<FieldOut> {
  const label = cleanLabel(input.label);
  const kind = input.kind;
  const rules = rulesFor(kind, input.rules);
  const flags: Flags = {
    showInList: Boolean(input.showInList), inHeading: Boolean(input.inHeading), searchable: Boolean(input.searchable),
    required: Boolean(input.required), private: Boolean(input.private), onCard: Boolean(input.onCard),
  };
  checkFlags(kind, flags);
  const options = (input.options ?? []).map((o) => ({ label: cleanLabel(o.label, "An answer"), capacity: cleanCapacity(o.capacity) }));
  if (options.length && !OPTION_KINDS.includes(kind)) throw new ValidationError(`A ${FIELD_KIND_WORDS[kind]} field has no list of answers`);
  if (options.some((o) => o.capacity !== null) && kind !== "MEMBERSHIP") throw new ValidationError("Only a club has a number of places");
  if (options.length > FIELD_LIMITS.options) throw new ValidationError(`At most ${FIELD_LIMITS.options} answers`);
  const seen = new Set<string>();
  for (const o of options) {
    if (seen.has(o.label.toLowerCase())) throw new ValidationError(`"${o.label}" is in the list twice`);
    seen.add(o.label.toLowerCase());
  }
  await checkFieldCount();
  if (flags.showInList) await checkListColumns(null);

  let id: string;
  try {
    id = await prisma.$transaction(async (tx) => {
      const top = await tx.studentField.aggregate({ _max: { order: true } });
      const f = await tx.studentField.create({
        data: { label, kind, rules: rules as Prisma.InputJsonValue, order: (top._max.order ?? 0) + 1, ...flags },
      });
      if (options.length) await tx.studentFieldOption.createMany({ data: options.map((o, i) => ({ fieldId: f.id, label: o.label, capacity: o.capacity, order: i + 1 })) });
      return f.id;
    });
  } catch (e) {
    if (isUniqueClash(e)) throw new ConflictError(`There is already a field called "${label}"`);
    throw e;
  }
  await recordAudit({ actorUserId, action: "studentField.create", targetType: "StudentField", targetId: id, detail: { label, kind, ...(options.length ? { options: options.map((o) => o.label) } : {}) } });
  return get(id);
}

export type FieldChange = Partial<Omit<FieldInput, "options">> & { version: number };

/** What a settings change says back: the field, and how many answers no longer fit when the rules changed. */
export type FieldChanged = FieldOut & { misfits?: number };

export async function update(actorUserId: string, id: string, change: FieldChange): Promise<FieldChanged> {
  const before = await get(id);
  if (before.archived) throw new ValidationError("Restore this field before changing it");
  const next = {
    label: change.label === undefined ? before.label : cleanLabel(change.label),
    kind: change.kind ?? before.kind,
    showInList: change.showInList ?? before.showInList,
    inHeading: change.inHeading ?? before.inHeading,
    searchable: change.searchable ?? before.searchable,
    required: change.required ?? before.required,
    private: change.private ?? before.private,
    onCard: change.onCard ?? before.onCard,
  };
  const kindChanged = next.kind !== before.kind;
  // A new kind starts from its own rules: the old kind's would not fit it.
  const rules = change.rules !== undefined ? rulesFor(next.kind, change.rules) : kindChanged ? rulesFor(next.kind, {}) : before.rules;
  const rulesChanged = JSON.stringify(rules) !== JSON.stringify(before.rules);
  const changed = (Object.keys(next) as (keyof typeof next)[]).filter((k) => next[k] !== before[k]);
  if (rulesChanged) changed.push("rules" as never);

  if (before.builtIn) {
    const fixed = changed.filter((k) => k !== "showInList" && k !== "required" && k !== "onCard");
    if (fixed.length) throw new ValidationError("A built-in detail can only be ordered, shown in the list or on the card, or made a must");
  }
  checkCard(before.builtIn, next.onCard);
  if (kindChanged && (await holdsAnswers(id))) {
    throw new ConflictError("This field already holds answers, so its kind cannot change. Make a new field and archive this one");
  }
  checkFlags(next.kind, next);
  if (kindChanged) {
    if (!OPTION_KINDS.includes(next.kind) && before.options.length) throw new ValidationError(`A ${FIELD_KIND_WORDS[next.kind]} field has no list of answers. Make a new field instead`);
  }
  if (next.showInList && !before.showInList) await checkListColumns(id);
  if (!changed.length) {
    if (change.version !== before.version) throw stale();
    return before;
  }

  try {
    const done = await prisma.studentField.updateMany({
      where: { id, version: change.version },
      data: { ...next, rules: rules as Prisma.InputJsonValue, version: { increment: 1 } },
    });
    if (!done.count) throw stale();
  } catch (e) {
    if (isUniqueClash(e)) throw new ConflictError(`There is already a field called "${next.label}"`);
    throw e;
  }
  await recordAudit({
    actorUserId, action: "studentField.update", targetType: "StudentField", targetId: id,
    detail: { label: next.label, changed, ...(next.label !== before.label ? { was: before.label } : {}) },
  });
  const after = await get(id);
  return rulesChanged ? { ...after, misfits: await misfitCount(after) } : after;
}

/** Put the fields in use in this order (every one of them, built-ins included). */
export async function reorder(actorUserId: string, ids: string[]): Promise<FieldOut[]> {
  const fields = await activeFields();
  const have = new Set(fields.map((f) => f.id));
  if (ids.length !== have.size || new Set(ids).size !== ids.length || !ids.every((x) => have.has(x))) {
    throw new ConflictError("The list of fields has changed. Reload and try again");
  }
  await prisma.$transaction(ids.map((fid, i) => prisma.studentField.update({ where: { id: fid }, data: { order: i + 1 } })));
  await recordAudit({ actorUserId, action: "studentField.update", targetType: "StudentField", detail: { reordered: true } });
  return activeFields();
}

export async function archive(actorUserId: string, id: string): Promise<FieldOut> {
  const f = await get(id);
  if (f.builtIn) throw new ValidationError("A built-in detail cannot be archived");
  if (f.archived) return f;
  // Off the list too, so bringing it back never goes over the column limit.
  await prisma.studentField.update({ where: { id }, data: { archivedAt: new Date(), showInList: false, version: { increment: 1 } } });
  await recordAudit({ actorUserId, action: "studentField.archive", targetType: "StudentField", targetId: id, detail: { label: f.label } });
  return get(id);
}

export async function restore(actorUserId: string, id: string): Promise<FieldOut> {
  const f = await get(id);
  if (!f.archived) return f;
  await checkFieldCount();
  const top = await prisma.studentField.aggregate({ where: { archivedAt: null }, _max: { order: true } });
  try {
    await prisma.studentField.update({ where: { id }, data: { archivedAt: null, order: (top._max.order ?? 0) + 1, version: { increment: 1 } } });
  } catch (e) {
    if (isUniqueClash(e)) throw new ConflictError(`There is already a field called "${f.label}". Rename that one first`);
    throw e;
  }
  await recordAudit({ actorUserId, action: "studentField.restore", targetType: "StudentField", targetId: id, detail: { label: f.label } });
  return get(id);
}

/** Only a field that never held an answer can go for good; any other is archived. */
export async function remove(actorUserId: string, id: string): Promise<{ deleted: true }> {
  const f = await get(id);
  if (f.builtIn) throw new ValidationError("A built-in detail cannot be deleted");
  if (await holdsAnswers(id)) throw new ConflictError("This field holds answers. Archive it instead");
  if (await prisma.fieldRequest.count({ where: { fieldId: id } })) throw new ConflictError("Students have been asked to fill in this field. Archive it instead");
  try {
    await prisma.studentField.delete({ where: { id } });
  } catch (e) {
    // An answer saved at this very moment: the database refuses, and so do we.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2003") throw new ConflictError("This field holds answers. Archive it instead");
    throw e;
  }
  await recordAudit({ actorUserId, action: "studentField.delete", targetType: "StudentField", targetId: id, detail: { label: f.label } });
  return { deleted: true };
}

// ---- The answers on offer (choices and clubs) ----------------------------------------------

async function optionField(id: string): Promise<FieldOut> {
  const f = await get(id);
  if (!OPTION_KINDS.includes(f.kind)) throw new ValidationError(`A ${FIELD_KIND_WORDS[f.kind]} field has no list of answers`);
  if (f.archived) throw new ValidationError("Restore this field before changing it");
  return f;
}

export async function addOption(actorUserId: string, fieldId: string, input: { label: string; capacity?: number | null }): Promise<FieldOut> {
  const f = await optionField(fieldId);
  const label = cleanLabel(input.label, "The answer");
  const capacity = cleanCapacity(input.capacity);
  if (capacity !== null && f.kind !== "MEMBERSHIP") throw new ValidationError("Only a club has a number of places");
  if (f.options.length >= FIELD_LIMITS.options) throw new ValidationError(`At most ${FIELD_LIMITS.options} answers`);
  try {
    await prisma.studentFieldOption.create({ data: { fieldId, label, capacity, order: Math.max(0, ...f.options.map((o) => o.order)) + 1 } });
  } catch (e) {
    if (isUniqueClash(e)) throw new ConflictError(`${f.label} already has an answer called "${label}"`);
    throw e;
  }
  await recordAudit({ actorUserId, action: "studentField.update", targetType: "StudentField", targetId: fieldId, detail: { label: f.label, changed: ["options"], added: label } });
  return get(fieldId);
}

export type OptionChange = { label?: string; capacity?: number | null; archived?: boolean };

export async function changeOption(actorUserId: string, fieldId: string, optionId: string, change: OptionChange): Promise<FieldOut> {
  const f = await optionField(fieldId);
  const o = f.options.find((x) => x.id === optionId);
  if (!o) throw new NotFoundError("Option", optionId);
  const label = change.label === undefined ? o.label : cleanLabel(change.label, "The answer");
  const capacity = change.capacity === undefined ? o.capacity : cleanCapacity(change.capacity);
  if (capacity !== null && capacity !== o.capacity && f.kind !== "MEMBERSHIP") throw new ValidationError("Only a club has a number of places");
  const archived = change.archived ?? o.archived;
  const changed = [label !== o.label && "label", capacity !== o.capacity && "capacity", archived !== o.archived && (archived ? "archived" : "restored")].filter(Boolean) as string[];
  if (!changed.length) return f;
  try {
    await prisma.studentFieldOption.update({
      where: { id: optionId },
      data: { label, capacity, ...(archived !== o.archived ? { archivedAt: archived ? new Date() : null } : {}) },
    });
  } catch (e) {
    if (isUniqueClash(e)) throw new ConflictError(`${f.label} already has an answer called "${label}"`);
    throw e;
  }
  await recordAudit({
    actorUserId, action: "studentField.update", targetType: "StudentField", targetId: fieldId,
    detail: { label: f.label, changed: ["options"], option: label, ...(label !== o.label ? { was: o.label } : {}), how: changed },
  });
  return get(fieldId);
}

/** Put the answers in this order. Answers left out keep their place after the ones listed. */
export async function reorderOptions(actorUserId: string, fieldId: string, ids: string[]): Promise<FieldOut> {
  const f = await optionField(fieldId);
  const known = new Set(f.options.map((o) => o.id));
  if (new Set(ids).size !== ids.length || !ids.every((x) => known.has(x))) throw new ConflictError("The list of answers has changed. Reload and try again");
  const rest = f.options.filter((o) => !ids.includes(o.id)).map((o) => o.id);
  await prisma.$transaction([...ids, ...rest].map((oid, i) => prisma.studentFieldOption.update({ where: { id: oid }, data: { order: i + 1 } })));
  await recordAudit({ actorUserId, action: "studentField.update", targetType: "StudentField", targetId: fieldId, detail: { label: f.label, changed: ["options"], reordered: true } });
  return get(fieldId);
}

/** The built-in detail a field row stands for, if any. */
export const isDetailKey = (k: string | null): k is DetailKey => k !== null && (DETAIL_KEYS as readonly string[]).includes(k);
