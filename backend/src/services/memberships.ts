import { Prisma, type MembershipState } from "@prisma/client";
import { FIELD_LIMITS, type FieldRules } from "@core";
import { prisma } from "../db/client.js";
import { recordAudit } from "./audit.js";
import { localDate } from "./attendance.js";
import { ConflictError, NotFoundError, ValidationError } from "./errors.js";
import { lockStudent } from "./students.js";

/**
 * Club memberships (a student field of the kind "Club or membership").
 *
 * A request starts REQUESTED, or CONFIRMED at once when the club does not need
 * confirming. REQUESTED -> CONFIRMED or DECLINED; CONFIRMED -> ENDED. Declined
 * and ended rows stay as history; asking again is a new row.
 *
 * Every change to one student's clubs runs under that student's row lock
 * (`lockStudent`), so "one club only" holds however many people tap at once.
 * A seat is taken under the club's own row lock (`SELECT … FOR UPDATE` on the
 * option), so two confirmations for the last seat cannot both succeed. Locks
 * are always taken student first, then club.
 *
 * The note is the ready reason staff tapped ("Paid at the office"); it stays on
 * the row and never goes into the audit.
 */

export type MembershipOut = {
  id: string;
  studentId: string;
  rollNo: string;
  name: string;
  /** Where the student is now: "BCA", 2, "A". */
  streamCode: string;
  year: number;
  section: string;
  fieldId: string;
  /** The field's name, "Clubs". */
  field: string;
  optionId: string;
  /** The club, "Music club". */
  option: string;
  state: MembershipState;
  note: string | null;
  requestedAt: string;
  decidedAt: string | null;
  endedOn: string | null;
};

const include = {
  student: { select: { rollNo: true, name: true, section: { select: { yearNumber: true, label: true, stream: { select: { code: true } } } } } },
  field: { select: { label: true } },
  option: { select: { label: true } },
} as const;
type Row = Prisma.MembershipGetPayload<{ include: typeof include }>;

function toOut(r: Row): MembershipOut {
  return {
    id: r.id,
    studentId: r.studentId,
    rollNo: r.student.rollNo,
    name: r.student.name,
    streamCode: r.student.section.stream.code,
    year: r.student.section.yearNumber,
    section: r.student.section.label,
    fieldId: r.fieldId,
    field: r.field.label,
    optionId: r.optionId,
    option: r.option.label,
    state: r.state,
    note: r.note,
    requestedAt: r.requestedAt.toISOString(),
    decidedAt: r.decidedAt?.toISOString() ?? null,
    endedOn: r.endedOn ? r.endedOn.toISOString().slice(0, 10) : null,
  };
}

const OPEN: MembershipState[] = ["REQUESTED", "CONFIRMED"];

async function one(id: string): Promise<MembershipOut> {
  const r = await prisma.membership.findUnique({ where: { id }, include });
  if (!r) throw new NotFoundError("Membership", id);
  return toOut(r);
}

function cleanNote(raw: unknown): string | null {
  const note = String(raw ?? "").trim().replace(/\s+/g, " ");
  if (!note) return null;
  if (note.length > FIELD_LIMITS.note) throw new ValidationError(`The note is too long (${FIELD_LIMITS.note} letters at most)`);
  return note;
}

const rulesOf = (r: Prisma.JsonValue): FieldRules => (r && typeof r === "object" && !Array.isArray(r) ? (r as FieldRules) : {});

/** Hold the club's row while a seat is taken, then check there is one. */
async function takeSeat(tx: Prisma.TransactionClient, optionId: string) {
  await tx.$queryRaw`SELECT "id" FROM "StudentFieldOption" WHERE "id" = ${optionId} FOR UPDATE`;
  const o = await tx.studentFieldOption.findUniqueOrThrow({ where: { id: optionId } });
  if (o.capacity === null) return;
  const taken = await tx.membership.count({ where: { optionId, state: "CONFIRMED" } });
  if (taken >= o.capacity) throw new ConflictError(`${o.label} is full (${taken} of ${o.capacity})`);
}

async function currentStudent(tx: Prisma.TransactionClient, studentId: string) {
  await lockStudent(tx, studentId);
  const s = await tx.student.findUniqueOrThrow({ where: { id: studentId }, select: { rollNo: true, status: true } });
  if (s.status !== "ACTIVE") throw new ValidationError("This student has left. Bring them back first");
  return s;
}

function isOpenClash(e: unknown) {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

// ---- Asking ----------------------------------------------------------------------------

export type RequestInput = { studentId: string; optionId: string; note?: string | null };

/** Record that a student asks to join a club. Confirmed at once when the club does not need confirming. */
export async function request(actorUserId: string, input: RequestInput): Promise<MembershipOut> {
  const opt = await prisma.studentFieldOption.findUnique({ where: { id: input.optionId }, include: { field: true } });
  if (!opt) throw new NotFoundError("Option", input.optionId);
  const f = opt.field;
  if (f.kind !== "MEMBERSHIP") throw new ValidationError(`${f.label} is not a club or membership. Its answer is filled in on the student`);
  if (f.archivedAt) throw new ValidationError(`${f.label} is no longer in use`);
  if (opt.archivedAt) throw new ValidationError(`${opt.label} is no longer offered`);
  const rules = rulesOf(f.rules);
  const note = cleanNote(input.note);
  const confirmAtOnce = rules.needsConfirm === false;

  let id: string;
  let rollNo = "";
  try {
    id = await prisma.$transaction(async (tx) => {
      ({ rollNo } = await currentStudent(tx, input.studentId));
      const open = await tx.membership.findMany({ where: { studentId: input.studentId, fieldId: f.id, state: { in: OPEN } }, include: { option: { select: { label: true } } } });
      const same = open.find((m) => m.optionId === opt.id);
      if (same) throw new ConflictError(same.state === "CONFIRMED" ? `Already a member of ${opt.label}` : `Already waiting for ${opt.label}`);
      if (!rules.several && open.length) {
        throw new ConflictError(`${f.label} allows one at a time: this student already has ${open[0].option.label}${open[0].state === "REQUESTED" ? " (waiting)" : ""}`);
      }
      if (confirmAtOnce) await takeSeat(tx, opt.id);
      const now = new Date();
      const m = await tx.membership.create({
        data: {
          studentId: input.studentId, fieldId: f.id, optionId: opt.id, note,
          state: confirmAtOnce ? "CONFIRMED" : "REQUESTED", requestedBy: actorUserId, requestedAt: now,
          ...(confirmAtOnce ? { decidedAt: now, decidedBy: actorUserId } : {}),
        },
      });
      return m.id;
    });
  } catch (e) {
    if (isOpenClash(e)) throw new ConflictError(`Already asked for ${opt.label}`);
    throw e;
  }
  await recordAudit({
    actorUserId, action: "membership.request", targetType: "Membership", targetId: id,
    detail: { rollNo, club: opt.label, field: f.label, state: confirmAtOnce ? "CONFIRMED" : "REQUESTED", ...(note ? { noteGiven: true } : {}) },
  });
  return one(id);
}

// ---- Deciding ---------------------------------------------------------------------------

type Decision = "confirm" | "decline" | "end";
const FROM: Record<Decision, MembershipState> = { confirm: "REQUESTED", decline: "REQUESTED", end: "CONFIRMED" };
const TO: Record<Decision, MembershipState> = { confirm: "CONFIRMED", decline: "DECLINED", end: "ENDED" };

async function decide(actorUserId: string, id: string, what: Decision, input: { note?: string | null }): Promise<MembershipOut> {
  const note = cleanNote(input.note);
  const m = await prisma.membership.findUnique({ where: { id }, include: { option: true, field: true, student: { select: { rollNo: true } } } });
  if (!m) throw new NotFoundError("Membership", id);
  if (what === "confirm") {
    if (m.field.archivedAt) throw new ValidationError(`${m.field.label} is no longer in use`);
    if (m.option.archivedAt) throw new ValidationError(`${m.option.label} is no longer offered`);
  }

  await prisma.$transaction(async (tx) => {
    // Student first, then the club: every path takes the locks in this order.
    if (what === "confirm") await currentStudent(tx, m.studentId);
    else await lockStudent(tx, m.studentId);
    const now = await tx.membership.findUniqueOrThrow({ where: { id } });
    if (now.state !== FROM[what]) {
      throw new ConflictError(
        what === "end" ? "This membership is not running any more"
          : now.state === "CONFIRMED" ? "This request was already confirmed"
          : "This request was already decided",
      );
    }
    if (what === "confirm") await takeSeat(tx, m.optionId);
    await tx.membership.update({
      where: { id },
      data: {
        state: TO[what],
        ...(note ? { note } : {}),
        ...(what === "end" ? { endedOn: new Date(`${localDate(new Date())}T00:00:00.000Z`) } : { decidedAt: new Date(), decidedBy: actorUserId }),
      },
    });
  });
  await recordAudit({
    actorUserId, action: `membership.${what}`, targetType: "Membership", targetId: id,
    detail: { rollNo: m.student.rollNo, club: m.option.label, field: m.field.label, state: TO[what], ...(note ? { noteGiven: true } : {}) },
  });
  return one(id);
}

/** Take a waiting request in; refused when the club is full. */
export const confirm = (actorUserId: string, id: string, input: { note?: string | null } = {}) => decide(actorUserId, id, "confirm", input);
/** Turn a waiting request down. */
export const decline = (actorUserId: string, id: string, input: { note?: string | null } = {}) => decide(actorUserId, id, "decline", input);
/** A member leaves the club; the seat is free at once. */
export const end = (actorUserId: string, id: string, input: { note?: string | null } = {}) => decide(actorUserId, id, "end", input);

// ---- Reading ----------------------------------------------------------------------------

export type MembershipQuery = {
  /** REQUESTED (default: the queue waiting for confirmation), CONFIRMED, DECLINED, ENDED, or "all". */
  state?: MembershipState | "all";
  fieldId?: string;
  optionId?: string;
  studentId?: string;
  limit?: number;
  /** The id of the last row already shown. */
  before?: string;
};

function whereFor(q: MembershipQuery, withDetails: boolean): Prisma.MembershipWhereInput {
  return {
    ...(q.state === "all" ? {} : { state: q.state ?? "REQUESTED" }),
    ...(q.fieldId ? { fieldId: q.fieldId } : {}),
    ...(q.optionId ? { optionId: q.optionId } : {}),
    ...(q.studentId ? { studentId: q.studentId } : {}),
    // A private club's members are seen only by those who may see contacts.
    ...(withDetails ? {} : { field: { private: false } }),
  };
}

/** One page of requests or memberships, oldest first (the queue is worked from the top). */
export async function list(q: MembershipQuery = {}, opts: { details?: boolean } = {}): Promise<MembershipOut[]> {
  const limit = Math.min(Math.max(q.limit ?? 50, 1), 200);
  const rows = await prisma.membership.findMany({
    where: whereFor(q, Boolean(opts.details)),
    include,
    orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
    take: limit,
    ...(q.before ? { cursor: { id: q.before }, skip: 1 } : {}),
  });
  return rows.map(toOut);
}

/** How many the same filter finds ("3 waiting for confirmation"). */
export async function count(q: MembershipQuery = {}, opts: { details?: boolean } = {}): Promise<{ total: number }> {
  return { total: await prisma.membership.count({ where: whereFor(q, Boolean(opts.details)) }) };
}
