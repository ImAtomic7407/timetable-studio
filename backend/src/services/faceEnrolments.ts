import { prisma } from "../db/client.js";
import { recordAudit } from "./audit.js";
import { NotFoundError, ServiceError, ValidationError } from "./errors.js";
import {
  cosine,
  dimsOf,
  decodeVector,
  getSettings,
  MAX_TEMPLATES,
  nextSeq,
  packTemplates,
  revokeForTeacher,
  seal,
  sealContext,
  unpackTemplates,
  unseal,
  type Dtype,
} from "./face.js";

/**
 * Face enrolment: a teacher, present and agreeing, looks at a registered kiosk
 * while `face.enrol` staff save up to five fingerprints. Each save writes a
 * consent row; removing writes a withdrawal. Enrolments are keyed by Teacher.id.
 */

/** Refused because the face is (nearly) someone else's. Carries who, for the staff member enrolling. */
export class FaceTooCloseError extends ServiceError {
  constructor(message: string, details: { teacherId: string; name: string; similarity: number }) {
    super(message, 409, "face_too_close", details);
  }
}

export type EnrolInput = {
  modelVersion: string;
  dtype: Dtype;
  /** Each fingerprint as base64 of little-endian float16/float32. */
  templates: string[];
  quality: number;
  /** The consent notice wording the teacher saw. */
  noticeVersion: string;
};

type Actor = { userId: string; deviceId: string };

/**
 * How close is too close, from the matching settings: at or above
 * `similarity + margin` the kiosk would take one for the other, so the save is
 * refused (most often the same person enrolled twice); from `similarity -
 * margin` up, the pair is saved but flagged as look-alikes so the kiosk can
 * ask for a card instead.
 */
function closeness(similarity: number, margin: number) {
  return { refuse: similarity + margin, lookAlike: similarity - margin };
}

async function teacherFor(teacherId: string) {
  const t = await prisma.teacher.findUnique({
    where: { id: teacherId },
    select: { id: true, name: true, employeeCode: true, account: { select: { user: { select: { isActive: true } } } } },
  });
  if (!t) throw new NotFoundError("Teacher", teacherId);
  return t;
}

export async function putEnrolment(teacherId: string, input: EnrolInput, actor: Actor) {
  const teacher = await teacherFor(teacherId);
  if (teacher.account && !teacher.account.user.isActive) {
    throw new ValidationError(`${teacher.name}'s account is switched off. Switch it on before registering their face.`);
  }
  const settings = await getSettings();
  const modelVersion = input.modelVersion.trim();
  if (!modelVersion) throw new ValidationError("modelVersion is required");
  if (settings.modelVersion && modelVersion !== settings.modelVersion) {
    throw new ValidationError(
      `This computer uses face model "${modelVersion}", but attendance is set to "${settings.modelVersion}". Update the computer, then register again.`,
    );
  }
  if (!input.templates.length || input.templates.length > MAX_TEMPLATES) {
    throw new ValidationError(`Send between 1 and ${MAX_TEMPLATES} fingerprints`);
  }
  if (!Number.isFinite(input.quality) || input.quality < 0 || input.quality > 1) throw new ValidationError("quality must be between 0 and 1");
  if (!input.noticeVersion.trim()) throw new ValidationError("noticeVersion is required");
  const dims = dimsOf(input.templates[0], input.dtype);
  if (!dims) throw new ValidationError("A fingerprint has a length no face model here uses");
  const vectors = input.templates.map((t) => decodeVector(t, input.dtype, dims));
  const plain = packTemplates(vectors);
  const { refuse, lookAlike } = closeness(settings.similarity, settings.margin);

  const result = await prisma.$transaction(async (tx) => {
    // Taking the seq first holds the counter lock: enrolment writes run one at
    // a time, so the comparison below sees every other committed face.
    const seq = await nextSeq(tx);
    const others = await tx.faceEnrolment.findMany({
      where: { modelVersion, revokedAt: null, NOT: { subjectType: "TEACHER", subjectId: teacher.id } },
    });
    let best: { id: string; subjectId: string; sim: number } | null = null;
    for (const o of others) {
      const theirs = unpackTemplates(unseal(o.templates, sealContext(o.subjectType, o.subjectId, o.modelVersion)));
      if (theirs[0]?.length !== dims) {
        throw new ValidationError(`Fingerprints for model "${modelVersion}" are ${theirs[0]?.length}-long here, not ${dims}`);
      }
      for (const a of vectors) for (const b of theirs) {
        const sim = cosine(a, b);
        if (!best || sim > best.sim) best = { id: o.id, subjectId: o.subjectId, sim };
      }
    }
    if (best && best.sim >= refuse) {
      const who = await tx.teacher.findUnique({ where: { id: best.subjectId }, select: { name: true } });
      const name = who?.name ?? "someone already registered";
      throw new FaceTooCloseError(`This face is too close to ${name}'s. If it is the same person, they are already registered.`, {
        teacherId: best.subjectId,
        name,
        similarity: Math.round(best.sim * 1000) / 1000,
      });
    }
    const lookAlikeOf = best && best.sim >= lookAlike ? best.id : null;
    const data = {
      templates: seal(plain, sealContext("TEACHER", teacher.id, modelVersion)),
      templateCount: vectors.length,
      quality: input.quality,
      lookAlikeOf,
      seq,
      enrolledById: actor.userId,
      deviceId: actor.deviceId,
      revokedAt: null,
      revokedWhy: null,
    };
    const before = await tx.faceEnrolment.findUnique({
      where: { subjectType_subjectId_modelVersion: { subjectType: "TEACHER", subjectId: teacher.id, modelVersion } },
      select: { id: true, revokedAt: true },
    });
    const row = await tx.faceEnrolment.upsert({
      where: { subjectType_subjectId_modelVersion: { subjectType: "TEACHER", subjectId: teacher.id, modelVersion } },
      create: { subjectType: "TEACHER", subjectId: teacher.id, teacherId: teacher.id, modelVersion, ...data },
      update: data,
    });
    // Both sides of a look-alike pair are flagged; the other row changes, so it gets a new seq too.
    if (lookAlikeOf) {
      const other = await tx.faceEnrolment.findUniqueOrThrow({ where: { id: lookAlikeOf }, select: { lookAlikeOf: true } });
      if (!other.lookAlikeOf) {
        await tx.faceEnrolment.update({ where: { id: lookAlikeOf }, data: { lookAlikeOf: row.id, seq: await nextSeq(tx) } });
      }
    }
    await tx.faceConsent.create({
      data: {
        subjectType: "TEACHER",
        subjectId: teacher.id,
        teacherId: teacher.id,
        action: "given",
        noticeVersion: input.noticeVersion.trim(),
        recordedById: actor.userId,
        deviceId: actor.deviceId,
      },
    });
    return { row, replaced: !!before && !before.revokedAt };
  });

  const lookAlikeName = result.row.lookAlikeOf ? await nameOfEnrolment(result.row.lookAlikeOf) : null;
  await recordAudit({
    action: "face.enrol",
    actorUserId: actor.userId,
    targetType: "teacher",
    targetId: teacher.id,
    detail: {
      teacher: teacher.name,
      kiosk: actor.deviceId,
      model: modelVersion,
      fingerprints: vectors.length,
      replaced: result.replaced,
      lookAlikeOf: lookAlikeName,
    },
  });
  return {
    teacherId: teacher.id,
    name: teacher.name,
    modelVersion,
    templateCount: vectors.length,
    quality: input.quality,
    replaced: result.replaced,
    lookAlike: lookAlikeName ? { name: lookAlikeName } : null,
    enrolledAt: result.row.updatedAt.toISOString(),
  };
}

async function nameOfEnrolment(enrolmentId: string): Promise<string | null> {
  const e = await prisma.faceEnrolment.findUnique({ where: { id: enrolmentId }, select: { subjectId: true } });
  if (!e) return null;
  const t = await prisma.teacher.findUnique({ where: { id: e.subjectId }, select: { name: true } });
  return t?.name ?? null;
}

/**
 * Take a teacher's face away ("removed" by staff, or "withdrawn" by the
 * teacher). Writes a consent withdrawal; kiosks forget them on their next sync.
 */
export async function revokeEnrolment(
  teacherId: string,
  why: "removed" | "withdrawn",
  actor: { userId: string; deviceId?: string | null },
) {
  const settings = await getSettings();
  const enrolled = await prisma.faceEnrolment.count({ where: { subjectType: "TEACHER", subjectId: teacherId } });
  if (!enrolled) throw new NotFoundError("Face registration for teacher", teacherId);
  const n = await prisma.$transaction(async (tx) => {
    const n = await revokeForTeacher(teacherId, why, tx);
    await tx.faceConsent.create({
      data: {
        subjectType: "TEACHER",
        subjectId: teacherId,
        teacherId,
        action: "withdrawn",
        noticeVersion: settings.noticeVersion,
        recordedById: actor.userId,
        deviceId: actor.deviceId ?? null,
      },
    });
    return n;
  });
  await recordAudit({ action: "face.revoke", actorUserId: actor.userId, targetType: "teacher", targetId: teacherId, detail: { why, enrolments: n } });
  return { teacherId, revoked: n };
}

export function consentHistory(teacherId: string) {
  return prisma.faceConsent.findMany({ where: { subjectType: "TEACHER", subjectId: teacherId }, orderBy: { at: "asc" } });
}

export type EnrolState = "not_enrolled" | "enrolled" | "enrol_again";

/** Who is registered, who needs it (again), the kiosks and the settings. */
export async function status() {
  const settings = await getSettings();
  const [teachers, enrolments, devices] = await Promise.all([
    prisma.teacher.findMany({
      select: { id: true, name: true, employeeCode: true, account: { select: { user: { select: { isActive: true } } } } },
      orderBy: { name: "asc" },
    }),
    prisma.faceEnrolment.findMany({
      where: { subjectType: "TEACHER", revokedAt: null },
      select: { id: true, subjectId: true, modelVersion: true, templateCount: true, quality: true, lookAlikeOf: true, updatedAt: true },
    }),
    prisma.faceDevice.findMany({ orderBy: { createdAt: "asc" } }),
  ]);
  const nameOfTeacher = new Map(teachers.map((t) => [t.id, t.name]));
  const subjectOfEnrolment = new Map(enrolments.map((e) => [e.id, e.subjectId]));
  const byTeacher = new Map<string, typeof enrolments>();
  for (const e of enrolments) byTeacher.set(e.subjectId, [...(byTeacher.get(e.subjectId) ?? []), e]);

  const rows = teachers.map((t) => {
    const mine = byTeacher.get(t.id) ?? [];
    const current = settings.modelVersion ? mine.find((e) => e.modelVersion === settings.modelVersion) : mine[0];
    const state: EnrolState = current ? "enrolled" : mine.length ? "enrol_again" : "not_enrolled";
    const lookAlikeTeacher = current?.lookAlikeOf ? subjectOfEnrolment.get(current.lookAlikeOf) : undefined;
    return {
      teacherId: t.id,
      name: t.name,
      employeeCode: t.employeeCode,
      accountActive: t.account ? t.account.user.isActive : null,
      state,
      modelVersion: current?.modelVersion ?? null,
      templateCount: current?.templateCount ?? 0,
      quality: current?.quality ?? null,
      enrolledAt: current?.updatedAt.toISOString() ?? null,
      lookAlike: lookAlikeTeacher ? { teacherId: lookAlikeTeacher, name: nameOfTeacher.get(lookAlikeTeacher) ?? null } : null,
    };
  });
  return {
    settings,
    teachers: rows,
    counts: {
      enrolled: rows.filter((r) => r.state === "enrolled").length,
      enrolAgain: rows.filter((r) => r.state === "enrol_again").length,
      notEnrolled: rows.filter((r) => r.state === "not_enrolled").length,
    },
    kiosks: devices.map((d) => ({
      id: d.id,
      name: d.name,
      lastSyncAt: d.lastSyncAt?.toISOString() ?? null,
      lastSeenAt: d.lastSeenAt?.toISOString() ?? null,
      modelVersion: d.modelVersion,
      revokedAt: d.revokedAt?.toISOString() ?? null,
      createdAt: d.createdAt.toISOString(),
    })),
  };
}
