import { randomUUID } from "node:crypto";
import { Prisma, type PlacementEnd, type StudentStatus } from "@prisma/client";
import { prisma } from "../db/client.js";
import { recordAudit } from "./audit.js";
import { record, snapshot, tracked } from "./history.js";
import { localDate } from "./attendance.js";
import { publishedClassNames } from "./classCatalog.js";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "./errors.js";
import { checkJoinedYear, joinedYearFor, makeRollNo, MAX_SERIAL, parseRollNo, sessionYear } from "./rollNo.js";
import { changedDetails, cleanDetails, DETAIL_KEYS, fromRow, looksLikePhone, toColumns, type Details, type DetailsIn } from "./studentDetails.js";
import type { MembershipState } from "@prisma/client";
import type { StoredValue } from "@core";
import { activeFields, cleanFieldsIn, columnsOf, sameValue, storedOf, type FieldOut, type FieldsIn } from "./studentFields.js";

/**
 * The students of the college.
 *
 * A student has a roll number (26BCA235; see rollNo.ts), a real class (a row of
 * the class catalogue, see catalog.ts) and a status. Where they are now is the
 * `sectionId` on the student; the classes they have been in are kept as
 * placements, with plain dates, so last month's attendance still points at the
 * class a student was in last month. A student who leaves or passes out is
 * never deleted: their status says so, with the date and the reason, and their
 * login (if they have one) is switched off.
 *
 * The published timetable's own class (`classId`/`className`) is looked up on
 * read from the catalogue row, never stored here.
 */

const accountSelect = {
  select: {
    username: true,
    isActive: true,
    lastLoginAt: true,
    qrCredentials: { where: { revokedAt: null }, select: { id: true }, take: 1 },
  },
} as const;

const include = { section: { include: { stream: true } }, account: { select: { user: accountSelect } } } as const;
type Row = Prisma.StudentGetPayload<{ include: typeof include }>;

export type StudentOut = {
  id: string;
  rollNo: string;
  admissionYear: number;
  serial: number;
  name: string;
  status: StudentStatus;
  /** The day the status last changed, "2027-03-05", or null for a student who has never left. */
  statusOn: string | null;
  statusReason: string | null;
  sectionId: string;
  streamCode: string;
  stream: string;
  year: number;
  section: string;
  /** The published timetable's class for this one, or null when it has none (yet). */
  classId: string | null;
  className: string | null;
  /** The class is no longer in the published timetable. */
  retired: boolean;
  /** Their own sign-in, once somebody has made one. */
  account: { username: string; isActive: boolean; lastLoginAt: string | null; hasCard: boolean } | null;
  /** Phone, email, parents' numbers, blood group, address. Null unless the reader may see them (`students.contacts`). */
  details: Details | null;
  /**
   * The answers to the student fields the reader may see, by field id, in their
   * stored form (bare text, a number, "2027-03-05", true/false, option ids).
   * Built-in details appear here too under their field's id. Empty fields are left out.
   */
  fields: Record<string, StoredValue>;
  /** Open club requests and memberships (waiting or confirmed) in the clubs the reader may see. */
  memberships: MembershipBrief[];
};

export type MembershipBrief = { id: string; fieldId: string; optionId: string; state: MembershipState };
type Extras = { fields: Record<string, StoredValue>; memberships: MembershipBrief[] };
const OPEN: MembershipState[] = ["REQUESTED", "CONFIRMED"];

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
/** A plain date as the database keeps it: midnight UTC of that date. */
const dbDay = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const place = (s: { stream: { code: string }; yearNumber: number; label: string }) => `${s.stream.code} year ${s.yearNumber} ${s.label}`;

const detailsOf = fromRow;

function toOut(r: Row, names: Awaited<ReturnType<typeof publishedClassNames>>, withDetails: boolean, extras: Extras): StudentOut {
  const c = names.get(r.sectionId);
  return {
    id: r.id,
    rollNo: r.rollNo,
    admissionYear: r.admissionYear,
    serial: r.serial,
    name: r.name,
    status: r.status,
    statusOn: day(r.statusOn),
    statusReason: r.statusReason,
    sectionId: r.sectionId,
    streamCode: r.section.stream.code,
    stream: r.section.stream.name,
    year: r.section.yearNumber,
    section: r.section.label,
    classId: c?.classId ?? null,
    className: c?.className ?? null,
    retired: Boolean(r.section.retiredAt),
    account: r.account
      ? { username: r.account.user.username, isActive: r.account.user.isActive, lastLoginAt: r.account.user.lastLoginAt?.toISOString() ?? null, hasCard: r.account.user.qrCredentials.length > 0 }
      : null,
    details: withDetails ? detailsOf(r) : null,
    ...extras,
  };
}

/** The fields this reader may see: private ones only with `students.contacts`. */
const visible = (defs: FieldOut[], withDetails: boolean) => defs.filter((f) => withDetails || !f.private);

/**
 * The field answers and open memberships for a page of students: one query
 * for the answers and one for the memberships, however long the page.
 */
async function extrasFor(rows: Row[], withDetails: boolean, defs?: FieldOut[]): Promise<Map<string, Extras>> {
  const seen = visible(defs ?? (await activeFields()), withDetails);
  const out = new Map<string, Extras>(rows.map((r) => [r.id, { fields: {}, memberships: [] }]));
  if (!rows.length) return out;
  for (const f of seen) {
    if (!f.builtIn) continue;
    for (const r of rows) {
      const v = detailsOf(r)[f.builtIn];
      if (v !== null && v !== undefined) out.get(r.id)!.fields[f.id] = v;
    }
  }
  const ids = rows.map((r) => r.id);
  const custom = seen.filter((f) => !f.builtIn && f.kind !== "MEMBERSHIP");
  const clubs = seen.filter((f) => f.kind === "MEMBERSHIP");
  const [values, memberships] = await Promise.all([
    custom.length ? prisma.studentFieldValue.findMany({ where: { studentId: { in: ids }, fieldId: { in: custom.map((f) => f.id) } } }) : [],
    clubs.length
      ? prisma.membership.findMany({
          where: { studentId: { in: ids }, fieldId: { in: clubs.map((f) => f.id) }, state: { in: OPEN } },
          select: { id: true, studentId: true, fieldId: true, optionId: true, state: true },
          orderBy: { requestedAt: "asc" },
        })
      : [],
  ]);
  const kindOf = new Map(custom.map((f) => [f.id, f.kind]));
  for (const v of values) {
    const stored = storedOf(kindOf.get(v.fieldId)!, v);
    if (stored !== null) out.get(v.studentId)!.fields[v.fieldId] = stored;
  }
  for (const m of memberships) out.get(m.studentId)!.memberships.push({ id: m.id, fieldId: m.fieldId, optionId: m.optionId, state: m.state });
  return out;
}

/** One student as the person who just wrote them sees them (contacts only for those allowed). */
async function one(id: string, withDetails = true): Promise<StudentOut> {
  const row = await prisma.student.findUnique({ where: { id }, include });
  if (!row) throw new NotFoundError("Student", id);
  const [names, extras] = await Promise.all([publishedClassNames(), extrasFor([row], withDetails)]);
  return toOut(row, names, withDetails, extras.get(id)!);
}

export type PlacementOut = { className: string; fromDay: string; toDay: string | null; endReason: PlacementEnd | null };
export type StudentProfile = {
  student: StudentOut;
  /** Whether a photo is on file; null when the reader may not see photos (`students.contacts`). */
  hasPhoto: boolean | null;
  /** The classes they have been in, newest first. */
  placements: PlacementOut[];
};

/**
 * One student's profile page: the same student the list shows (contacts and
 * private fields only for those allowed), whether a photo is on file, and the
 * classes they have been in.
 */
export async function profile(id: string, opts: { details?: boolean } = {}): Promise<StudentProfile> {
  const withDetails = Boolean(opts.details);
  const student = await one(id, withDetails);
  const [rows, names, photo] = await Promise.all([
    prisma.studentPlacement.findMany({
      where: { studentId: id },
      orderBy: [{ fromDay: "desc" }, { id: "asc" }],
      select: { sectionId: true, fromDay: true, toDay: true, endReason: true, section: { select: { yearNumber: true, label: true, stream: { select: { code: true } } } } },
    }),
    publishedClassNames(),
    withDetails ? prisma.studentPhoto.findUnique({ where: { studentId: id }, select: { studentId: true } }) : null,
  ]);
  return {
    student,
    hasPhoto: withDetails ? Boolean(photo) : null,
    placements: rows.map((p) => ({
      className: names.get(p.sectionId)?.className ?? place(p.section),
      fromDay: day(p.fromDay)!, toDay: day(p.toDay), endReason: p.endReason,
    })),
  };
}

/** The years students joined in, newest first: what the "Joined" filter offers. */
export async function joinedYears(): Promise<number[]> {
  const rows = await prisma.student.groupBy({ by: ["admissionYear"], orderBy: { admissionYear: "desc" } });
  return rows.map((r) => r.admissionYear);
}

// ---- The classes a student can be put in ---------------------------------------------

export type ClassChoice = { id: string; label: string; className: string | null; retired: boolean; students: number };
export type StreamChoice = { code: string; name: string; years: { year: number; sections: ClassChoice[] }[] };

/**
 * Every stream with its years and the class letters that really exist, for the
 * pickers. A class the published timetable no longer has is listed only while
 * students are still in it.
 */
export async function classes(): Promise<StreamChoice[]> {
  const [streams, counts, names] = await Promise.all([
    prisma.stream.findMany({ orderBy: { code: "asc" }, include: { sections: { orderBy: [{ yearNumber: "asc" }, { label: "asc" }] } } }),
    prisma.student.groupBy({ by: ["sectionId"], where: { status: "ACTIVE" }, _count: { _all: true } }),
    publishedClassNames(),
  ]);
  const inClass = new Map(counts.map((c) => [c.sectionId, c._count._all]));
  const out: StreamChoice[] = [];
  for (const st of streams) {
    const years = new Map<number, ClassChoice[]>();
    for (const s of st.sections) {
      const students = inClass.get(s.id) ?? 0;
      if (s.retiredAt && !students) continue;
      const list = years.get(s.yearNumber) ?? [];
      list.push({ id: s.id, label: s.label, className: names.get(s.id)?.className ?? null, retired: Boolean(s.retiredAt), students });
      years.set(s.yearNumber, list);
    }
    if (years.size) out.push({ code: st.code, name: st.name, years: [...years].map(([year, sections]) => ({ year, sections })) });
  }
  return out;
}

// ---- Reading -------------------------------------------------------------------------

export type StudentQuery = {
  streamCode?: string;
  year?: number;
  sectionId?: string;
  /** The class letter, "A". */
  section?: string;
  /** The year they joined, 2026. */
  admissionYear?: number;
  /** Part of a name or a roll number; for those who may see contacts, also a phone number or an email. */
  q?: string;
  /** "active" (default), "left", "passed" or "all". */
  status?: "active" | "left" | "passed" | "all";
  limit?: number;
  sort?: StudentSort;
  /** The id of the last student already shown. */
  before?: string;
  /**
   * Student-field filters, each "fieldId:value": an option id (a choice or a club), "yes"/"no",
   * "waiting" (a club request not yet confirmed) or "empty". Several for one field: any of them;
   * for different fields: all of them.
   */
  cf?: string[];
};

/** How the list is ordered: roll number (default), name, or year joined (newest first). */
export type StudentSort = "roll" | "name" | "joined";

const STATUS_OF: Record<NonNullable<StudentQuery["status"]>, StudentStatus[] | null> = {
  active: ["ACTIVE"],
  left: ["LEFT"],
  passed: ["PASSED_OUT"],
  all: null,
};

const ORDER: Record<StudentSort, Prisma.StudentOrderByWithRelationInput[]> = {
  roll: [{ admissionYear: "asc" }, { serial: "asc" }, { id: "asc" }],
  name: [{ name: "asc" }, { id: "asc" }],
  joined: [{ admissionYear: "desc" }, { serial: "asc" }, { id: "asc" }],
};

/** One "fieldId:value" filter as a condition on the student. */
function fieldFilter(f: FieldOut, value: string): Prisma.StudentWhereInput {
  const v = value.trim();
  const refuse = () => new ValidationError(`"${value}" is not a filter ${f.label} offers`);
  if (f.builtIn) {
    if (v === "empty") return { [f.builtIn]: null };
    throw refuse();
  }
  if (f.kind === "MEMBERSHIP") {
    if (v === "empty") return { memberships: { none: { fieldId: f.id, state: { in: OPEN } } } };
    if (v === "waiting") return { memberships: { some: { fieldId: f.id, state: "REQUESTED" } } };
    if (!f.options.some((o) => o.id === v)) throw refuse();
    return { memberships: { some: { optionId: v, state: "CONFIRMED" } } };
  }
  if (v === "empty") return { fieldValues: { none: { fieldId: f.id } } };
  if (f.kind === "YES_NO") {
    if (v !== "yes" && v !== "no") throw refuse();
    return { fieldValues: { some: { fieldId: f.id, flag: v === "yes" } } };
  }
  if (f.kind === "CHOICE") {
    if (!f.options.some((o) => o.id === v)) throw refuse();
    return { fieldValues: { some: { fieldId: f.id, choices: { has: v } } } };
  }
  throw refuse();
}

/** The student-field filters: any of the values given for one field, all of the fields. */
function fieldFilters(cf: string[], defs: FieldOut[], withDetails: boolean): Prisma.StudentWhereInput[] {
  const byField = new Map<string, Prisma.StudentWhereInput[]>();
  for (const one of cf) {
    const at = one.indexOf(":");
    if (at < 1) throw new ValidationError(`"${one}" is not a filter`);
    const fieldId = one.slice(0, at);
    const f = defs.find((x) => x.id === fieldId);
    if (!f) throw new NotFoundError("Field", fieldId);
    // Filtering by a private field would tell anyone what it holds.
    if (f.private && !withDetails) throw new ForbiddenError();
    const list = byField.get(fieldId) ?? [];
    list.push(fieldFilter(f, one.slice(at + 1)));
    byField.set(fieldId, list);
  }
  return [...byField.values()].map((c) => (c.length === 1 ? c[0] : { OR: c }));
}

/** The searchable student fields (Text, Phone, Email) the reader may see: the words as typed, or without spaces and dashes. */
function searchFields(q: string, defs: FieldOut[], withDetails: boolean): Prisma.StudentWhereInput[] {
  const ids = visible(defs, withDetails).filter((f) => f.searchable && !f.builtIn).map((f) => f.id);
  if (!ids.length) return [];
  const bare = q.replace(/[\s-]/g, "");
  const text = [{ text: { contains: q, mode: "insensitive" as const } }, ...(bare && bare !== q ? [{ text: { contains: bare, mode: "insensitive" as const } }] : [])];
  return [{ fieldValues: { some: { fieldId: { in: ids }, OR: text } } }];
}

/** The filter shared by the list and its count, so "N students" is always what the list would show. */
function whereFor(query: StudentQuery, withDetails: boolean, defs: FieldOut[]): Prisma.StudentWhereInput {
  const q = query.q?.trim();
  const statuses = STATUS_OF[query.status ?? "active"];
  const section = {
    ...(query.streamCode ? { stream: { code: query.streamCode.toUpperCase() } } : {}),
    ...(query.year ? { yearNumber: query.year } : {}),
    ...(query.section ? { label: query.section } : {}),
  };
  // A phone number or an email is looked for only on behalf of someone who may see them:
  // otherwise searching would tell anyone whether a number belongs to a student.
  const digits = q ? q.replace(/\D/g, "") : "";
  const found = q
    ? [
        { name: { contains: q, mode: "insensitive" as const } },
        { rollNo: { contains: q.replace(/[\s-]/g, ""), mode: "insensitive" as const } },
        ...(withDetails && looksLikePhone(q)
          ? [{ phone: { contains: digits } }, { fatherPhone: { contains: digits } }, { motherPhone: { contains: digits } }]
          : []),
        ...(withDetails && q.includes("@") ? [{ email: { contains: q.toLowerCase() } }] : []),
        ...searchFields(q, defs, withDetails),
      ]
    : null;
  const filters = query.cf?.length ? fieldFilters(query.cf, defs, withDetails) : [];
  return {
    ...(filters.length ? { AND: filters } : {}),
    ...(statuses ? { status: { in: statuses } } : {}),
    ...(query.sectionId ? { sectionId: query.sectionId } : {}),
    ...(query.admissionYear ? { admissionYear: query.admissionYear } : {}),
    ...(Object.keys(section).length ? { section } : {}),
    ...(found ? { OR: found } : {}),
  };
}

/** One page of students (roll-number order unless asked otherwise). Never the whole college at once. */
export async function list(query: StudentQuery = {}, opts: { details?: boolean } = {}): Promise<StudentOut[]> {
  const withDetails = Boolean(opts.details);
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
  const defs = await activeFields();
  const rows = await prisma.student.findMany({
    where: whereFor(query, withDetails, defs),
    include,
    orderBy: ORDER[query.sort ?? "roll"],
    take: limit,
    ...(query.before ? { cursor: { id: query.before }, skip: 1 } : {}),
  });
  const [names, extras] = await Promise.all([publishedClassNames(), extrasFor(rows, withDetails, defs)]);
  return rows.map((r) => toOut(r, names, withDetails, extras.get(r.id)!));
}

/** How many students the same filter finds in all (the list itself comes a page at a time). */
export async function count(query: StudentQuery = {}, opts: { details?: boolean } = {}): Promise<{ total: number }> {
  const withDetails = Boolean(opts.details);
  return { total: await prisma.student.count({ where: whereFor(query, withDetails, await activeFields()) }) };
}

export type PlaceCount = {
  sectionId: string;
  streamCode: string;
  stream: string;
  year: number;
  section: string;
  count: number;
  classId: string | null;
  className: string | null;
};

/** Where the students are: a head count per class. A handful of rows, however many students there are. */
export async function whereTheyAre(): Promise<{ total: number; places: PlaceCount[] }> {
  const groups = await prisma.student.groupBy({ by: ["sectionId"], where: { status: "ACTIVE" }, _count: { _all: true } });
  if (!groups.length) return { total: 0, places: [] };
  const [sections, names] = await Promise.all([
    prisma.section.findMany({ where: { id: { in: groups.map((g) => g.sectionId) } }, include: { stream: true } }),
    publishedClassNames(),
  ]);
  const by = new Map(sections.map((s) => [s.id, s]));
  const places = groups
    .map((g): PlaceCount => {
      const s = by.get(g.sectionId)!;
      const c = names.get(g.sectionId);
      return { sectionId: s.id, streamCode: s.stream.code, stream: s.stream.name, year: s.yearNumber, section: s.label, count: g._count._all, classId: c?.classId ?? null, className: c?.className ?? null };
    })
    .sort((a, b) => a.streamCode.localeCompare(b.streamCode) || a.year - b.year || a.section.localeCompare(b.section));
  return { total: places.reduce((n, p) => n + p.count, 0), places };
}

// ---- Checking what was sent ------------------------------------------------------------

function cleanName(raw: unknown): string {
  const name = String(raw ?? "").trim().replace(/\s+/g, " ");
  if (!name) throw new ValidationError("The name is needed");
  if (name.length > 120) throw new ValidationError("The name is too long (120 letters at most)");
  return name;
}

function isP2002(e: unknown): e is { code: string; meta?: { target?: string[] | string } } {
  return typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002";
}

/** The class a new student goes into: it must exist and be in the published timetable. */
async function sectionFor(sectionId: string) {
  const section = await prisma.section.findUnique({ where: { id: sectionId }, include: { stream: true } });
  if (!section) throw new ValidationError("That class does not exist");
  if (section.retiredAt) throw new ValidationError(`${place(section)} is not in the published timetable any more`);
  return section;
}

/** Hold this student's row until the transaction ends: every change to one student (and their clubs) goes one at a time. */
export async function lockStudent(tx: Prisma.TransactionClient, id: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Student" WHERE "id" = ${id} FOR UPDATE`;
  if (!rows.length) throw new NotFoundError("Student", id);
}

// ---- Student fields on write --------------------------------------------------------------

/**
 * Check the `fields` sent with a student together with the details sent the
 * old way. A built-in detail sent in `fields` (by its field id) wins over the
 * same detail sent at the top level; both are tidied by `cleanDetails`.
 */
function cleanAll(
  defs: FieldOut[],
  input: DetailsIn & { fields?: FieldsIn },
  ctx: { held?: Map<string, StoredValue | null>; byLabel?: boolean },
): { details: Partial<Details>; values: Map<string, StoredValue | null> } {
  const { details: fromFields, values } = cleanFieldsIn(defs, input.fields ?? {}, { today: localDate(new Date()), ...ctx });
  const sent: DetailsIn = {};
  for (const k of DETAIL_KEYS) if (input[k] !== undefined) sent[k] = input[k];
  return { details: cleanDetails({ ...sent, ...fromFields }), values };
}

/** A field id sent that is not in use: an archived field says so (422), any other is unknown (404). */
async function checkInUse(defs: FieldOut[], fields: FieldsIn | undefined) {
  const unknown = Object.keys(fields ?? {}).filter((k) => !defs.some((f) => f.id === k));
  if (!unknown.length) return;
  const archived = await prisma.studentField.findFirst({ where: { id: { in: unknown } }, select: { label: true } });
  if (archived) throw new ValidationError(`${archived.label} is no longer in use`);
  throw new NotFoundError("Field", unknown[0]);
}

/** A field marked "must be filled" that is empty. Only the fields in `only` when given (an edit checks what it edits). */
function checkRequired(
  defs: FieldOut[],
  filled: (f: FieldOut) => boolean,
  opts: { withDetails: boolean; only?: Set<string> },
) {
  for (const f of visible(defs, opts.withDetails || Boolean(opts.only))) {
    if (!f.required || f.kind === "MEMBERSHIP" || (opts.only && !opts.only.has(f.id))) continue;
    if (!filled(f)) throw new ValidationError(`${f.label} must be filled in`);
  }
}

const isFilled = (details: Partial<Details>, values: Map<string, StoredValue | null>) => (f: FieldOut) =>
  f.builtIn ? (details[f.builtIn] ?? null) !== null : (values.get(f.id) ?? null) !== null;

/** Save the answers: a value replaces the one kept, null clears it. Inside the student's transaction. */
async function writeValues(tx: Prisma.TransactionClient, actorUserId: string, studentId: string, defs: FieldOut[], values: Map<string, StoredValue | null>) {
  for (const [fieldId, v] of values) {
    const f = defs.find((x) => x.id === fieldId)!;
    if (v === null) {
      await tx.studentFieldValue.deleteMany({ where: { studentId, fieldId } });
      continue;
    }
    const cols = columnsOf(f.kind, v);
    await tx.studentFieldValue.upsert({
      where: { studentId_fieldId: { studentId, fieldId } },
      create: { studentId, fieldId, ...cols, updatedBy: actorUserId },
      update: { ...cols, updatedBy: actorUserId },
    });
  }
}

/** The answers a student holds now for these fields, in stored form. */
async function heldValues(studentId: string, defs: FieldOut[], fieldIds: string[]): Promise<Map<string, StoredValue | null>> {
  const held = new Map<string, StoredValue | null>();
  const ids = fieldIds.filter((id) => defs.some((f) => f.id === id && !f.builtIn));
  if (!ids.length) return held;
  const rows = await prisma.studentFieldValue.findMany({ where: { studentId, fieldId: { in: ids } } });
  for (const r of rows) held.set(r.fieldId, storedOf(defs.find((f) => f.id === r.fieldId)!.kind, r));
  return held;
}

// ---- Writing ----------------------------------------------------------------------------

/** Roll numbers are handed out under a lock, one per year joined, so two people adding at once never get the same one. */
const SERIAL_LOCK = 7301;

async function lockYear(tx: Prisma.TransactionClient, year: number) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${SERIAL_LOCK}::int, ${year}::int)`;
}

/** The highest number already given among those who joined in that year (0 when none). */
async function highestSerial(tx: Prisma.TransactionClient, year: number): Promise<number> {
  const r = await tx.$queryRaw<{ m: number | null }[]>`SELECT MAX("serial")::int AS m FROM "Student" WHERE "admissionYear" = ${year}`;
  return r[0]?.m ?? 0;
}

/** The roll number is made by the system and never typed or changed: not here, not later. */
export type StudentInput = DetailsIn & {
  name: string;
  sectionId: string;
  /** The year they joined; the class's own year decides it when left out (a second-year joined last session). */
  admissionYear?: number;
  /** Answers to the student fields, by field id. */
  fields?: FieldsIn;
};

/** Whether the writer may see contacts and private fields: what comes back, and which "must be filled" fields they are asked for. */
export type WriteOptions = { details?: boolean };

export async function create(actorUserId: string, input: StudentInput, opts: WriteOptions = {}): Promise<StudentOut> {
  const withDetails = opts.details ?? true;
  const name = cleanName(input.name);
  const defs = await activeFields();
  await checkInUse(defs, input.fields);
  const { details, values } = cleanAll(defs, input, {});
  checkRequired(defs, isFilled(details, values), { withDetails });
  const section = await sectionFor(String(input.sectionId ?? ""));
  const session = sessionYear(localDate(new Date()));
  const year = input.admissionYear ?? joinedYearFor(session, section.yearNumber);
  checkJoinedYear(year, session);
  makeRollNo(year, section.stream.code, 1); // a stream code that cannot sit in a roll number is refused before anything is written

  const id = randomUUID();
  let rollNo = "";
  for (let attempt = 0; ; attempt++) {
    try {
      rollNo = await prisma.$transaction(async (tx) => tracked(
        tx, { students: [id] },
        (text: string) => ({ actorId: actorUserId, area: "students", action: "student.create", summary: `Added ${name} (${text}) to ${place(section)}`, count: 1, targetId: id }),
        async () => {
          await lockYear(tx, year);
          const serial = (await highestSerial(tx, year)) + 1;
          const text = makeRollNo(year, section.stream.code, serial);
          await tx.student.create({ data: { id, rollNo: text, admissionYear: year, serial, name, sectionId: section.id, ...toColumns(details) } });
          await tx.studentPlacement.create({ data: { studentId: id, sectionId: section.id, fromDay: dbDay(localDate(new Date())) } });
          await writeValues(tx, actorUserId, id, defs, values);
          return text;
        },
        {},
      ));
      break;
    } catch (e) {
      if (!isP2002(e)) throw e;
      if (attempt >= 2) throw new ConflictError("Another student was added at the same moment. Try again");
    }
  }
  const filled = [...values].filter(([, v]) => v !== null).map(([fid]) => defs.find((f) => f.id === fid)!.label);
  await recordAudit({ actorUserId, action: "student.create", targetType: "Student", targetId: id, detail: { rollNo, name, place: place(section), ...(filled.length ? { fields: filled } : {}) } });
  return one(id, withDetails);
}

/** What can be changed later: the name, the class, every personal detail and the field answers. Never the roll number. */
export type StudentChange = DetailsIn & { name?: string; sectionId?: string; fields?: FieldsIn };

/** Rename, change a detail or an answer, or move to another class. Moving keeps the old class in the history. */
export async function update(actorUserId: string, id: string, change: StudentChange, opts: WriteOptions = {}): Promise<StudentOut> {
  const withDetails = opts.details ?? true;
  const before = await prisma.student.findUnique({ where: { id }, include: { section: { include: { stream: true } }, account: { select: { userId: true } } } });
  if (!before) throw new NotFoundError("Student", id);

  const name = change.name === undefined ? before.name : cleanName(change.name);
  const defs = await activeFields();
  await checkInUse(defs, change.fields);
  const held = change.fields ? await heldValues(id, defs, Object.keys(change.fields)) : new Map<string, StoredValue | null>();
  const { details, values } = cleanAll(defs, change, { held });
  // "Must be filled" is checked only for what this edit touches: an old empty answer elsewhere never blocks a rename.
  const edited = new Set([...values.keys(), ...defs.filter((f) => f.builtIn && f.builtIn in details).map((f) => f.id)]);
  checkRequired(defs, isFilled(details, values), { withDetails, only: edited });
  for (const [fid, v] of [...values]) if (sameValue(held.get(fid), v)) values.delete(fid);
  const changedAnswers = [...values.keys()].map((fid) => defs.find((f) => f.id === fid)!.label);
  const changedFields = changedDetails(detailsOf(before), details);
  const target = change.sectionId && change.sectionId !== before.sectionId ? await prisma.section.findUnique({ where: { id: change.sectionId }, include: { stream: true } }) : null;
  if (change.sectionId && change.sectionId !== before.sectionId) {
    if (!target) throw new ValidationError("That class does not exist");
    if (target.retiredAt) throw new ValidationError(`${place(target)} is not in the published timetable any more`);
    if (before.status !== "ACTIVE") throw new ValidationError("This student has left. Bring them back before moving them to a class");
  }
  if (name === before.name && changedFields.length === 0 && values.size === 0 && !target) return one(id, withDetails);

  const today = dbDay(localDate(new Date()));
  const said = target ? `Moved ${name} (${before.rollNo}) from ${place(before.section)} to ${place(target)}`
    : name !== before.name ? `Renamed ${before.name} (${before.rollNo}) to ${name}`
    : `Changed ${name}'s details (${before.rollNo})`;
  await prisma.$transaction(async (tx) => {
    await lockStudent(tx, id);
    await tracked(tx, { students: [id] }, { actorId: actorUserId, area: "students", action: "student.update", summary: said, count: 1, targetId: id }, async () => {
      if (name !== before.name) {
        await tx.student.update({ where: { id }, data: { name } });
        if (before.account) await tx.user.update({ where: { id: before.account.userId }, data: { name } });
      }
      if (changedFields.length) {
        await tx.student.update({ where: { id }, data: toColumns(Object.fromEntries(changedFields.map((k) => [k, details[k] ?? null]))) });
      }
      await writeValues(tx, actorUserId, id, defs, values);
      if (target) {
        const open = await tx.studentPlacement.findFirst({ where: { studentId: id, toDay: null }, orderBy: { fromDay: "desc" } });
        if (open && open.fromDay.getTime() === today.getTime()) {
          // Put in a class earlier today: correct that entry rather than keep one that lasted no time.
          await tx.studentPlacement.update({ where: { id: open.id }, data: { sectionId: target.id } });
        } else {
          if (open) await tx.studentPlacement.update({ where: { id: open.id }, data: { toDay: today, endReason: "MOVED" } });
          await tx.studentPlacement.create({ data: { studentId: id, sectionId: target.id, fromDay: today } });
        }
        await tx.student.update({ where: { id }, data: { sectionId: target.id } });
      }
    });
  });

  const detail = { rollNo: before.rollNo, name };
  if (target) await recordAudit({ actorUserId, action: "student.move", targetType: "Student", targetId: id, detail: { ...detail, from: place(before.section), to: place(target) } });
  if (name !== before.name) await recordAudit({ actorUserId, action: "student.update", targetType: "Student", targetId: id, detail: { ...detail, was: before.name } });
  // Which details and answers changed, never what they were changed to: the audit log cannot be edited later.
  const fields = [...changedFields, ...changedAnswers];
  if (fields.length) await recordAudit({ actorUserId, action: "student.update", targetType: "Student", targetId: id, detail: { ...detail, fields } });
  return one(id, withDetails);
}

export type StatusChange = {
  status: StudentStatus;
  /** The day it happened, "2027-03-05". Today when left out. Never in the future. */
  on?: string;
  reason?: string;
  /** For coming back: the class to return to. The class they were last in when left out. */
  sectionId?: string;
};

const END_OF: Record<"LEFT" | "PASSED_OUT", PlacementEnd> = { LEFT: "LEFT", PASSED_OUT: "PASSED_OUT" };
const SAYS: Record<StudentStatus, string> = { ACTIVE: "student.return", LEFT: "student.leave", PASSED_OUT: "student.passout" };

/** A student leaves, passes out, or comes back. Leaving ends their class and switches their login off. */
export async function setStatus(actorUserId: string, id: string, change: StatusChange, opts: WriteOptions = {}): Promise<StudentOut> {
  const before = await prisma.student.findUnique({ where: { id }, include: { section: { include: { stream: true } } } });
  if (!before) throw new NotFoundError("Student", id);
  const today = localDate(new Date());
  const on = change.on ?? today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(on) || Number.isNaN(dbDay(on).getTime())) throw new ValidationError("The date must look like 2027-03-05");
  if (on > today) throw new ValidationError("The date cannot be in the future");
  const reason = change.reason?.trim().slice(0, 200) || null;
  if (change.status === before.status) throw new ValidationError(before.status === "ACTIVE" ? "This student is already in a class" : "This student has already been marked that way");
  if (change.status !== "ACTIVE" && before.status !== "ACTIVE") throw new ValidationError("Bring this student back first, then mark them again");

  let backTo = before.section;
  if (change.status === "ACTIVE") {
    const wanted = change.sectionId ?? before.sectionId;
    const s = await prisma.section.findUnique({ where: { id: wanted }, include: { stream: true } });
    if (!s) throw new ValidationError("That class does not exist");
    if (s.retiredAt) throw new ValidationError(`${place(s)} is not in the published timetable any more. Choose another class`);
    backTo = s;
  }

  let clubsEnded = 0;
  const said = change.status === "ACTIVE" ? `${before.name} (${before.rollNo}) came back to ${place(backTo)} on ${on}`
    : `${before.name} (${before.rollNo}) ${change.status === "LEFT" ? "left" : "passed out"} on ${on}`;
  await prisma.$transaction(async (tx) => {
    await lockStudent(tx, id);
    const snap = await snapshot(tx, { students: [id] });
    const now = await tx.student.findUniqueOrThrow({ where: { id }, include: { account: { select: { userId: true } } } });
    if (now.status !== before.status) throw new ConflictError("Someone just changed this student. Reload and try again");
    if (change.status === "ACTIVE") {
      await tx.studentPlacement.create({ data: { studentId: id, sectionId: backTo.id, fromDay: dbDay(on) } });
      await tx.student.update({ where: { id }, data: { status: "ACTIVE", statusOn: dbDay(on), statusReason: reason, sectionId: backTo.id } });
    } else {
      const open = await tx.studentPlacement.findFirst({ where: { studentId: id, toDay: null }, orderBy: { fromDay: "desc" } });
      if (open && dbDay(on) < open.fromDay) throw new ValidationError(`That is before they joined this class (${day(open.fromDay)})`);
      if (open) await tx.studentPlacement.update({ where: { id: open.id }, data: { toDay: dbDay(on), endReason: END_OF[change.status] } });
      await tx.student.update({ where: { id }, data: { status: change.status, statusOn: dbDay(on), statusReason: reason } });
      // Their clubs end with them, so the seats are free at once; requests still waiting are declined.
      const ended = await tx.membership.updateMany({ where: { studentId: id, state: "CONFIRMED" }, data: { state: "ENDED", endedOn: dbDay(on) } });
      const declined = await tx.membership.updateMany({
        where: { studentId: id, state: "REQUESTED" },
        data: { state: "DECLINED", decidedAt: new Date(), decidedBy: actorUserId, note: change.status === "LEFT" ? "Left the college" : "Passed out" },
      });
      clubsEnded = ended.count + declined.count;
    }
    // The sign-in follows the status: no class, no login.
    const userId = now.account?.userId;
    if (userId) {
      await tx.user.update({ where: { id: userId }, data: { isActive: change.status === "ACTIVE" } });
      if (change.status !== "ACTIVE") await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
    }
    await record(tx, { actorId: actorUserId, area: "students", action: SAYS[change.status], summary: said, count: 1, targetId: id }, snap, { students: [id] });
  });

  await recordAudit({
    actorUserId, action: SAYS[change.status] as "student.return", targetType: "Student", targetId: id,
    detail: {
      rollNo: before.rollNo, name: before.name, on, ...(reason ? { reason } : {}),
      ...(change.status === "ACTIVE" ? { to: place(backTo) } : { from: place(before.section) }),
      ...(clubsEnded ? { clubsEnded } : {}),
    },
  });
  return one(id, opts.details ?? true);
}

// ---- Adding many at once ---------------------------------------------------------------

/**
 * One line of a class list. The class is given as a catalogue id, or in words
 * (stream, year, letter). The roll number is made by the system and is left
 * out; one is given only when loading students who already have theirs (a list
 * from before this system), and then it is kept exactly as given.
 */
export type ImportRow = DetailsIn & {
  rollNo?: string;
  name: string;
  sectionId?: string;
  stream?: string;
  year?: number;
  section?: string;
  admissionYear?: number;
  /** Answers to the student fields. Keys are field ids or a field's name (a sheet's column heading). */
  fields?: FieldsIn;
};
export type ImportResult = {
  added: number;
  skipped: { row: number; rollNo: string; reason: string }[];
  /** The roll number each added row was given, so the list can be checked against the sheet. */
  made: { row: number; rollNo: string }[];
};
export type ImportOptions = {
  /** Add a student even when a current student of the same name is already in that class. */
  allowSameName?: boolean;
  /** The importer may see contacts and private fields (so "must be filled" covers those too). */
  details?: boolean;
};

const MAX_IMPORT = 2000;
/** A roll number given by hand may not jump this far above the highest one: one typo must not push every later number out of range. */
const MAX_JUMP = 1000;

type Good = {
  row: number;
  id: string;
  name: string;
  sec: Prisma.SectionGetPayload<{ include: { stream: true } }>;
  details: ReturnType<typeof cleanDetails>;
  values: Map<string, StoredValue | null>;
  given: ReturnType<typeof parseRollNo> | null;
  year: number;
};

/**
 * Add many students at once (a class list). A row that is wrong or already
 * there is skipped and reported with the reason; the rest still go in, in one
 * transaction. Roll numbers are handed out inside it, under the same lock as a
 * single add, from the highest number there is. One audit line for the whole
 * import, not one per student.
 */
export async function importMany(actorUserId: string, rows: ImportRow[], opts: ImportOptions = {}): Promise<ImportResult> {
  if (!rows.length) throw new ValidationError("There are no students to add");
  if (rows.length > MAX_IMPORT) throw new ValidationError(`Add at most ${MAX_IMPORT} students at a time`);

  const sections = await prisma.section.findMany({ include: { stream: true } });
  const byId = new Map(sections.map((s) => [s.id, s]));
  const byWords = new Map<string, (typeof sections)[number]>();
  for (const s of sections) {
    byWords.set(`${s.stream.code}|${s.yearNumber}|${s.label}`.toLowerCase(), s);
    byWords.set(`${s.stream.name}|${s.yearNumber}|${s.label}`.toLowerCase(), s);
  }
  const session = sessionYear(localDate(new Date()));
  const defs = await activeFields();
  const withDetails = opts.details ?? true;

  const skipped: ImportResult["skipped"] = [];
  const good: Good[] = [];
  const seenRoll = new Map<string, number>();
  const seenSerial = new Set<string>();
  const seenName = new Map<string, number>();
  rows.forEach((r, i) => {
    const n = i + 1;
    try {
      const name = cleanName(r.name);
      const { details, values } = cleanAll(defs, r, { byLabel: true });
      checkRequired(defs, isFilled(details, values), { withDetails });
      const sec = r.sectionId
        ? byId.get(r.sectionId)
        : byWords.get(`${String(r.stream ?? "").trim()}|${r.year}|${String(r.section ?? "").trim()}`.toLowerCase());
      if (!sec) throw new ValidationError("There is no such class");
      if (sec.retiredAt) throw new ValidationError(`${place(sec)} is not in the published timetable any more`);
      const given = r.rollNo?.trim() ? parseRollNo(r.rollNo) : null;
      let year: number;
      if (given) {
        if (sec.stream.code !== given.streamCode) throw new ValidationError(`The roll number says ${given.streamCode} but the class is ${sec.stream.code}`);
        if (seenRoll.has(given.rollNo)) throw new ValidationError(`The roll number appears twice in this list (row ${seenRoll.get(given.rollNo)})`);
        const sKey = `${given.admissionYear}|${given.serial}`;
        if (seenSerial.has(sKey)) throw new ValidationError(`Number ${given.serial} of ${given.admissionYear} appears twice in this list`);
        year = given.admissionYear;
        seenRoll.set(given.rollNo, n);
        seenSerial.add(sKey);
      } else {
        year = r.admissionYear ?? joinedYearFor(session, sec.yearNumber);
        checkJoinedYear(year, session);
        makeRollNo(year, sec.stream.code, 1);
      }
      const nameKey = `${sec.id}|${name.toLowerCase()}`;
      if (!opts.allowSameName && seenName.has(nameKey)) throw new ValidationError(`${name} is in this list twice for ${place(sec)} (row ${seenName.get(nameKey)})`);
      seenName.set(nameKey, n);
      good.push({ row: n, id: randomUUID(), name, sec, details, values, given, year });
    } catch (e) {
      skipped.push({ row: n, rollNo: String(r?.rollNo ?? ""), reason: e instanceof Error ? e.message : "Not valid" });
    }
  });

  const made: ImportResult["made"] = [];
  let added = 0;
  if (good.length) {
    const from = dbDay(localDate(new Date()));
    await prisma.$transaction(async (tx) => {
      // Every year touched is locked, in order, before anything is read: the checks below are made inside the lock.
      const years = [...new Set(good.map((g) => g.year))].sort((a, b) => a - b);
      for (const y of years) await lockYear(tx, y);
      const top = new Map<number, number>();
      for (const y of years) top.set(y, await highestSerial(tx, y));

      const givens = good.filter((g) => g.given);
      const have = givens.length
        ? await tx.student.findMany({
            where: { OR: [{ rollNo: { in: givens.map((g) => g.given!.rollNo) } }, { admissionYear: { in: years }, serial: { in: givens.map((g) => g.given!.serial) } }] },
            select: { rollNo: true, admissionYear: true, serial: true },
          })
        : [];
      const haveRoll = new Set(have.map((h) => h.rollNo));
      const haveSerial = new Set(have.map((h) => `${h.admissionYear}|${h.serial}`));
      const sameName = new Set<string>();
      if (!opts.allowSameName) {
        const there = await tx.student.findMany({
          where: { status: "ACTIVE", sectionId: { in: [...new Set(good.map((g) => g.sec.id))] } },
          select: { sectionId: true, name: true },
        });
        for (const t of there) sameName.add(`${t.sectionId}|${t.name.toLowerCase()}`);
      }

      const fresh: Good[] = [];
      for (const g of good) {
        const why = g.given && haveRoll.has(g.given.rollNo) ? "Already a student"
          : g.given && haveSerial.has(`${g.given.admissionYear}|${g.given.serial}`) ? `Number ${g.given.serial} of ${g.given.admissionYear} is already given to another student`
          : g.given && g.given.serial > (top.get(g.year) ?? 0) + MAX_JUMP ? `Number ${g.given.serial} is far above the highest one given so far in ${g.year} (${top.get(g.year) ?? 0}). Check it`
          : !opts.allowSameName && sameName.has(`${g.sec.id}|${g.name.toLowerCase()}`) ? `${g.name} is already in ${place(g.sec)}`
          : null;
        if (why) skipped.push({ row: g.row, rollNo: g.given?.rollNo ?? "", reason: why });
        else fresh.push(g);
      }

      // The next number for each year starts above both the database and the numbers given in this list.
      const next = new Map<number, number>();
      for (const y of years) {
        const given = fresh.filter((g) => g.year === y && g.given).map((g) => g.given!.serial);
        next.set(y, Math.max(top.get(y) ?? 0, ...given));
      }
      const rowsOut: Prisma.StudentCreateManyInput[] = [];
      for (const g of fresh) {
        let rollNo: string, serial: number;
        if (g.given) ({ rollNo, serial } = g.given);
        else {
          serial = (next.get(g.year) ?? 0) + 1;
          if (serial > MAX_SERIAL) { skipped.push({ row: g.row, rollNo: "", reason: `No more roll numbers are left for ${g.year}` }); continue; }
          next.set(g.year, serial);
          rollNo = makeRollNo(g.year, g.sec.stream.code, serial);
        }
        rowsOut.push({ id: g.id, rollNo, admissionYear: g.year, serial, name: g.name, sectionId: g.sec.id, ...toColumns(g.details) });
        made.push({ row: g.row, rollNo });
      }
      if (rowsOut.length) {
        const byId = new Map(fresh.map((g) => [g.id, g]));
        await tx.student.createMany({ data: rowsOut });
        await tx.studentPlacement.createMany({ data: rowsOut.map((r) => ({ studentId: r.id!, sectionId: byId.get(r.id!)!.sec.id, fromDay: from })) });
        const answers: Prisma.StudentFieldValueCreateManyInput[] = [];
        for (const r of rowsOut) {
          for (const [fieldId, v] of byId.get(r.id!)!.values) {
            if (v !== null) answers.push({ studentId: r.id!, fieldId, ...columnsOf(defs.find((f) => f.id === fieldId)!.kind, v), updatedBy: actorUserId });
          }
        }
        if (answers.length) await tx.studentFieldValue.createMany({ data: answers });
        const sorted = [...made].sort((a, b) => a.row - b.row);
        const range = sorted.length === 1 ? sorted[0].rollNo : `${sorted[0].rollNo} to ${sorted[sorted.length - 1].rollNo}`;
        await record(tx, {
          actorId: actorUserId, area: "students", action: "student.import", count: rowsOut.length,
          summary: `Added ${rowsOut.length} student${rowsOut.length === 1 ? "" : "s"} from a list (${range})`,
        }, new Map(), { students: rowsOut.map((r) => r.id!) });
      }
      added = rowsOut.length;
    }, { timeout: 30_000 });
  }
  skipped.sort((a, b) => a.row - b.row);
  made.sort((a, b) => a.row - b.row);
  await recordAudit({
    actorUserId, action: "student.import", targetType: "Student",
    detail: { added, skipped: skipped.length, ...(made.length ? { first: made[0].rollNo, last: made[made.length - 1].rollNo } : {}) },
  });
  return { added, skipped, made };
}
