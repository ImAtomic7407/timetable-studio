import { NoticeTarget, Prisma } from "@prisma/client";
import type { FieldRules, StoredValue } from "@core";
import { prisma } from "../db/client.js";
import { recordAudit } from "./audit.js";
import { checkDate, localDate } from "./attendance.js";
import { publishedClassNames } from "./classCatalog.js";
import { addDays } from "./classDay.js";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "./errors.js";
import { announce } from "./live.js";
import { checkAudience, targetNames } from "./noticeBoard.js";
import { activeFields, create as createField, get as getField, storedOf, type FieldInput, type FieldOut } from "./studentFields.js";
import { update as updateStudent } from "./students.js";
import { cleanDateOfBirth, dayToColumn, fromRow } from "./studentDetails.js";
import { slidingLimit } from "./slidingLimit.js";
import type { Me } from "./studentWho.js";

/**
 * Information requests: the office asks students to fill in one student field
 * (docs/superpowers/specs/2026-11-19-student-connections-design.md §7).
 * A student answers only the field the request names, for themselves, through
 * the same cleaning the office's own form uses (students.update). The answer
 * itself never goes into the audit log.
 */

export const MAX_NOTE = 500;
const PER_PAGE = 50;

/** A student's answers: 30 an hour covers a few requests and retries. */
const answers = slidingLimit([{ ms: 3600_000, max: 30 }], "You have sent a lot of answers in the last hour. Wait a little and try again.");
export const resetAnswerLimits = () => answers.reset();

type Perms = ReadonlySet<string>;

const withAudience = { audience: true, field: { select: { id: true, label: true, kind: true, private: true, builtIn: true, archivedAt: true } } } satisfies Prisma.FieldRequestInclude;
type Row = Prisma.FieldRequestGetPayload<{ include: typeof withAudience }>;

const isOpen = (r: { closedAt: Date | null; until: string | null }, today: string) => !r.closedAt && (!r.until || r.until >= today);

/** Students a request goes to: current students of its classes and streams (or all). */
function audienceWhere(r: Row): Prisma.StudentWhereInput {
  const active = { status: "ACTIVE" } as const;
  if (r.everyone) return active;
  const classes = r.audience.filter((a) => a.kind === NoticeTarget.CLASS).map((a) => a.targetId);
  const streams = r.audience.filter((a) => a.kind === NoticeTarget.STREAM).map((a) => a.targetId);
  return { ...active, OR: [{ sectionId: { in: classes } }, { section: { streamId: { in: streams } } }] };
}

/** Students who hold an answer for the request's field. */
function answeredWhere(r: Row): Prisma.StudentWhereInput {
  const f = r.field;
  return f.builtIn ? { [f.builtIn]: { not: null } } : { fieldValues: { some: { fieldId: f.id } } };
}

const asked = (r: Row): Prisma.StudentWhereInput => audienceWhere(r);
const answeredOf = (r: Row): Prisma.StudentWhereInput => ({ AND: [audienceWhere(r), answeredWhere(r)] });
const missingOf = (r: Row): Prisma.StudentWhereInput => ({ AND: [audienceWhere(r), { NOT: answeredWhere(r) }] });

/** A private field's progress is for people who may see private answers. */
function checkMayWatch(r: Row, perms: Perms) {
  if (r.field.private && !perms.has("students.contacts")) throw new ForbiddenError("This asks for private details. You need the students' contacts permission to follow it");
}

// ---- The office ---------------------------------------------------------------------------------------

export type RequestOut = {
  id: string;
  field: { id: string; label: string; kind: string; private: boolean };
  note: string;
  until: string | null;
  everyone: boolean;
  to: { kind: "stream" | "class"; id: string; name: string }[];
  createdByName: string;
  createdAt: string;
  closedAt: string | null;
  /** Students must answer before using the app. */
  mandatory: boolean;
  open: boolean;
  /** Students asked, and how many have answered (null when the field is private and the reader may not follow it). */
  asked: number;
  answered: number | null;
};

async function toOut(r: Row, names: Map<string, string>, perms: Perms, today: string): Promise<RequestOut> {
  const mayCount = !r.field.private || perms.has("students.contacts");
  const [askedN, answeredN] = await Promise.all([prisma.student.count({ where: asked(r) }), mayCount ? prisma.student.count({ where: answeredOf(r) }) : Promise.resolve(null)]);
  return {
    id: r.id,
    field: { id: r.field.id, label: r.field.label, kind: r.field.kind, private: r.field.private },
    note: r.note, until: r.until, everyone: r.everyone,
    to: r.audience
      .map((a) => ({ kind: a.kind === NoticeTarget.STREAM ? "stream" as const : "class" as const, id: a.targetId, name: names.get(a.targetId) ?? "A class no longer on the timetable" }))
      .sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name)),
    createdByName: r.createdByName,
    createdAt: r.createdAt.toISOString(),
    closedAt: r.closedAt?.toISOString() ?? null,
    mandatory: r.mandatory,
    open: isOpen(r, today),
    asked: askedN, answered: answeredN,
  };
}

async function find(id: string): Promise<Row> {
  const r = await prisma.fieldRequest.findUnique({ where: { id }, include: withAudience });
  if (!r) throw new NotFoundError("Request", id);
  return r;
}

/** Every request, newest first, with how many have answered. */
export async function officeList(perms: Perms, now = new Date()): Promise<{ requests: RequestOut[] }> {
  const rows = await prisma.fieldRequest.findMany({ include: withAudience, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 100 });
  const names = await targetNames();
  const today = localDate(now);
  return { requests: await Promise.all(rows.map((r) => toOut(r, names, perms, today))) };
}

export type RequestInput = {
  fieldId?: string;
  newField?: FieldInput;
  note?: string;
  until?: string | null;
  /** "Must answer": the student app opens it as a full screen until answered. Normal ask when left out. */
  mandatory?: boolean;
  everyone?: boolean;
  streams?: string[];
  classes?: string[];
};

export async function create(userId: string, input: RequestInput, perms: Perms, now = new Date()): Promise<RequestOut> {
  const today = localDate(now);
  if (Boolean(input.fieldId) === Boolean(input.newField)) throw new ValidationError("Pick a field, or make a new one, to ask for");
  const note = (input.note ?? "").trim();
  if (!note) throw new ValidationError("Say why you need it, for example: Needed for the scholarship list");
  if (note.length > MAX_NOTE) throw new ValidationError(`The note is too long (${MAX_NOTE} letters at most)`);
  const until = input.until ? input.until : null;
  if (until) {
    checkDate(until);
    if (until < today) throw new ValidationError("The last day cannot be in the past");
    if (until > addDays(today, 366)) throw new ValidationError("The last day can be at most a year away");
  }
  const audience = await checkAudience({ everyone: input.everyone, streamIds: input.streams, classIds: input.classes });

  // Every check that can refuse comes before anything is made.
  let field: FieldOut | null = null;
  if (input.fieldId) {
    field = await getField(input.fieldId);
    if (field.archived) throw new ValidationError(`${field.label} is no longer in use`);
  } else {
    if (!perms.has("students.settings")) throw new ForbiddenError("Making a new student field needs the students settings permission");
    if (input.newField!.kind === "MEMBERSHIP") throw new ValidationError("A club cannot be asked for here. Clubs have their own requests");
  }
  const kind = field?.kind ?? input.newField!.kind;
  const isPrivate = field?.private ?? Boolean(input.newField!.private);
  if (kind === "MEMBERSHIP") throw new ValidationError("A club cannot be asked for here. Clubs have their own requests");
  if (isPrivate && !perms.has("students.contacts")) throw new ForbiddenError("This is a private field. Asking for it needs the students' contacts permission");

  field ??= await createField(userId, input.newField!);
  const author = await prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
  const row = await prisma.fieldRequest.create({
    data: {
      fieldId: field.id, note, until, mandatory: input.mandatory === true, everyone: audience.everyone, createdByUserId: userId, createdByName: author?.name ?? "College office",
      audience: {
        create: audience.everyone ? [] : [
          ...audience.streams.map((targetId) => ({ kind: NoticeTarget.STREAM, targetId })),
          ...audience.classes.map((targetId) => ({ kind: NoticeTarget.CLASS, targetId })),
        ],
      },
    },
    include: withAudience,
  });
  await recordAudit({ actorUserId: userId, action: "fieldRequest.create", targetType: "FieldRequest", targetId: row.id, detail: { field: field.label, until, everyone: audience.everyone } });
  return toOut(row, await targetNames(), perms, today);
}

/**
 * The standing request every student has to answer: date of birth, must answer,
 * from "System". Made once; asked again at every start-up in case it is missing.
 */
export async function ensureBirthDateRequest(now = new Date()): Promise<void> {
  const field = await prisma.studentField.findFirst({ where: { builtIn: "dateOfBirth", archivedAt: null }, select: { id: true } });
  if (!field) return;
  const open = await prisma.fieldRequest.findFirst({ where: { fieldId: field.id, mandatory: true, closedAt: null, everyone: true }, select: { id: true } });
  if (open) return;
  await prisma.fieldRequest.create({
    data: { fieldId: field.id, note: "The college needs your date of birth. It confirms it is you when you sign in on a new phone.", until: null, mandatory: true, everyone: true, createdByName: "System", createdAt: now },
  });
}

/** Stop asking. Answers already given stay. */
export async function close(userId: string, id: string, perms: Perms, now = new Date()): Promise<RequestOut> {
  const r = await find(id);
  if (!r.closedAt && r.field.builtIn === "dateOfBirth" && r.mandatory && (await getField(r.fieldId)).required) {
    throw new ConflictError("Date of birth is asked of every student, so this request stays open");
  }
  if (!r.closedAt) {
    await prisma.fieldRequest.update({ where: { id }, data: { closedAt: now } });
    await recordAudit({ actorUserId: userId, action: "fieldRequest.close", targetType: "FieldRequest", targetId: id, detail: { field: r.field.label } });
  }
  return toOut(await find(id), await targetNames(), perms, localDate(now));
}

export type Progress = { asked: number; answered: number; byClass: { classId: string; className: string; asked: number; answered: number }[] };

/** Answered out of asked, overall and class by class. */
export async function progress(id: string, perms: Perms): Promise<Progress> {
  const r = await find(id);
  checkMayWatch(r, perms);
  const [a, b] = await Promise.all([
    prisma.student.groupBy({ by: ["sectionId"], where: asked(r), _count: { _all: true } }),
    prisma.student.groupBy({ by: ["sectionId"], where: answeredOf(r), _count: { _all: true } }),
  ]);
  const done = new Map(b.map((g) => [g.sectionId, g._count._all]));
  const names = await publishedClassNames();
  const sections = await prisma.section.findMany({ where: { id: { in: a.map((g) => g.sectionId) } }, select: { id: true, yearNumber: true, label: true, stream: { select: { code: true } } } });
  const nameOf = new Map(sections.map((s) => [s.id, names.get(s.id)?.className ?? `${s.stream.code} ${s.yearNumber} ${s.label}`]));
  const byClass = a
    .map((g) => ({ classId: g.sectionId, className: nameOf.get(g.sectionId) ?? "Class", asked: g._count._all, answered: done.get(g.sectionId) ?? 0 }))
    .sort((x, y) => x.className.localeCompare(y.className));
  return { asked: byClass.reduce((n, c) => n + c.asked, 0), answered: byClass.reduce((n, c) => n + c.answered, 0), byClass };
}

export type Missing = { rows: { name: string; rollNo: string; className: string }[]; next: string | null };

/** Who has not answered, class by class then roll no., 50 at a time (`after` = the last page's `next`). */
export async function missing(id: string, perms: Perms, after?: string): Promise<Missing> {
  const r = await find(id);
  checkMayWatch(r, perms);
  const [sec, roll] = after?.split("|") ?? [];
  const where: Prisma.StudentWhereInput = sec && roll
    ? { AND: [missingOf(r), { OR: [{ sectionId: { gt: sec } }, { sectionId: sec, rollNo: { gt: roll } }] }] }
    : missingOf(r);
  const rows = await prisma.student.findMany({
    where, orderBy: [{ sectionId: "asc" }, { rollNo: "asc" }], take: PER_PAGE + 1,
    select: { name: true, rollNo: true, sectionId: true, section: { select: { yearNumber: true, label: true, stream: { select: { code: true } } } } },
  });
  const names = await publishedClassNames();
  const page = rows.slice(0, PER_PAGE);
  const last = page[page.length - 1];
  return {
    rows: page.map((s) => ({ name: s.name, rollNo: s.rollNo, className: names.get(s.sectionId)?.className ?? `${s.section.stream.code} ${s.section.yearNumber} ${s.section.label}` })),
    next: rows.length > PER_PAGE && last ? `${last.sectionId}|${last.rollNo}` : null,
  };
}

// ---- What a student sees -------------------------------------------------------------------------------

export type StudentRequest = {
  id: string;
  note: string;
  until: string | null;
  /** What to ask for: the field's own words, kind and rules. No ids of fields. */
  field: { label: string; kind: string; rules: FieldRules; options: { id: string; label: string }[] };
  value: StoredValue | null;
  answered: boolean;
  /** Opens as a full screen before anything else until answered. */
  mandatory: boolean;
};

/** Requests open now for this student: the whole college, their stream or their class. */
async function openRows(me: Me, today: string): Promise<Row[]> {
  return prisma.fieldRequest.findMany({
    where: {
      closedAt: null,
      AND: [
        { OR: [{ until: null }, { until: { gte: today } }] },
        { OR: [{ everyone: true }, { audience: { some: { targetId: { in: [me.sectionId, me.streamId] } } } }] },
      ],
      field: { archivedAt: null },
    },
    include: withAudience, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 20,
  });
}

/** The student's own current answers for these fields, in stored form. */
async function ownValues(studentId: string, defs: FieldOut[]): Promise<Map<string, StoredValue | null>> {
  const out = new Map<string, StoredValue | null>();
  const custom = defs.filter((f) => !f.builtIn);
  const [s, rows] = await Promise.all([
    prisma.student.findUniqueOrThrow({ where: { id: studentId } }),
    custom.length ? prisma.studentFieldValue.findMany({ where: { studentId, fieldId: { in: custom.map((f) => f.id) } } }) : [],
  ]);
  for (const f of defs) if (f.builtIn) out.set(f.id, fromRow(s)[f.builtIn] ?? null);
  for (const v of rows) out.set(v.fieldId, storedOf(defs.find((f) => f.id === v.fieldId)!.kind, v));
  return out;
}

async function shownTo(me: Me, rows: Row[]): Promise<StudentRequest[]> {
  if (!rows.length) return [];
  const defs = (await activeFields()).filter((f) => rows.some((r) => r.fieldId === f.id));
  const held = await ownValues(me.id, defs);
  return rows.flatMap((r) => {
    const f = defs.find((d) => d.id === r.fieldId);
    if (!f) return [];
    const value = held.get(f.id) ?? null;
    return [{
      id: r.id, note: r.note, until: r.until,
      field: { label: f.label, kind: f.kind, rules: f.rules, options: f.options.filter((o) => !o.archived).map((o) => ({ id: o.id, label: o.label })) },
      value, answered: value !== null, mandatory: r.mandatory,
    }];
  });
}

export async function openFor(me: Me, now = new Date()): Promise<StudentRequest[]> {
  return shownTo(me, await openRows(me, localDate(now)));
}

/** How many open requests this student has not answered yet. */
export async function unansweredCount(me: Me, now = new Date()): Promise<number> {
  return (await openFor(me, now)).filter((r) => !r.answered).length;
}

/**
 * The student's answer to one request. The field comes from the request, never
 * from what was sent. Refused while viewing as someone, once closed or past its
 * last day, and for a request not meant for this student.
 */
export async function answer(me: Me, viewingAs: boolean, requestId: string, value: unknown, now = new Date()): Promise<StudentRequest> {
  if (viewingAs) throw new ForbiddenError("Answers are the student's own. Viewing as a student cannot send one");
  const r = await prisma.fieldRequest.findUnique({ where: { id: requestId }, include: withAudience });
  const meant = r && (r.everyone || r.audience.some((a) => a.targetId === me.sectionId || a.targetId === me.streamId));
  if (!r || !meant) throw new NotFoundError("Request", requestId);
  if (!isOpen(r, localDate(now)) || r.field.archivedAt) throw new ConflictError("The office has stopped asking for this");
  if (value !== null && typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean" && !(Array.isArray(value) && value.every((v) => typeof v === "string"))) {
    throw new ValidationError("That answer cannot be read");
  }
  if (r.field.builtIn === "dateOfBirth") {
    // Once given, only the office can change it: a person who knew only the password must not be able to set their own.
    const onFile = async () => (await prisma.student.findUnique({ where: { id: me.id }, select: { dateOfBirth: true } }))?.dateOfBirth;
    const refuse = () => new ConflictError("Ask the office to change your date of birth.");
    if (await onFile()) throw refuse();
    answers.check(me.userId, now.getTime());
    if (typeof value !== "string" || !value.trim()) throw new ValidationError("Date of birth must be filled in");
    const iso = cleanDateOfBirth(value, localDate(now));
    // The write itself refuses if a date appeared since the look above (two phones at once).
    const done = await prisma.student.updateMany({ where: { id: me.id, dateOfBirth: null }, data: { dateOfBirth: dayToColumn(iso) } });
    if (!done.count) throw refuse();
  } else {
    answers.check(me.userId, now.getTime());
    // Same cleaning and rules as the office's own form; the actor on the record is the student.
    await updateStudent(me.userId, me.id, { fields: { [r.fieldId]: value as StoredValue } }, { details: false });
  }
  // Which request, never what was answered.
  await recordAudit({ actorUserId: me.userId, action: "fieldRequest.answer", targetType: "FieldRequest", targetId: r.id, detail: { rollNo: me.rollNo, field: r.field.label } });
  announce(["students", "field-requests"]);
  const [out] = await shownTo(me, [r]);
  return out;
}
