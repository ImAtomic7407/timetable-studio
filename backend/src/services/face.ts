import type { FaceSettings, FaceSubject, Prisma } from "@prisma/client";
import { prisma } from "../db/client.js";
import { sealFace, unsealFace } from "../auth/faceKey.js";
import { recordAudit } from "./audit.js";
import { ValidationError } from "./errors.js";
import { log } from "../log/logger.js";
import { sweepFaceLogins } from "./faceLoginCore.js";

/**
 * Face attendance, the shared part: settings, the sync counter, fingerprint
 * (embedding) packing and sealing, and taking enrolments away (revocation,
 * the orphan sweep, pruning old tombstones). Design: docs/design-face-attendance.md.
 *
 * Fingerprints never leave the server except unsealed to a registered kiosk
 * over its own route (faceSync.ts). Nothing here logs or audits a vector.
 */

type Db = Prisma.TransactionClient | typeof prisma;

// ---- Settings ------------------------------------------------------------------

export type FaceSettingsView = Omit<FaceSettings, "id" | "updatedAt"> & { updatedAt: string | null };

const DEFAULTS = {
  similarity: 0.45,
  margin: 0.08,
  framesNeeded: 3,
  framesWindow: 5,
  livenessRequired: true,
  libraryDays: 7,
  modelVersion: "",
  // v2: the notice also covers marking teachers in at the attendance desk.
  noticeVersion: "v2",
  loginSimilarity: 0.5,
  loginModelVersion: "auraface-v1",
  deskMarking: "card_or_face",
};

/** How teachers are marked at the attendance desk. Marking by hand always works. */
export const DESK_MARKING = ["card", "face", "card_or_face"] as const;
export type DeskMarking = (typeof DESK_MARKING)[number];

export async function getSettings(db: Db = prisma): Promise<FaceSettingsView> {
  const row = await db.faceSettings.findUnique({ where: { id: "default" } });
  if (!row) return { ...DEFAULTS, updatedAt: null };
  const { id: _id, updatedAt, ...rest } = row;
  return { ...rest, updatedAt: updatedAt.toISOString() };
}

export type SettingsPatch = Partial<Omit<FaceSettingsView, "updatedAt">>;

/** Change the matching thresholds and library lifetime. Ranges are checked together. */
export async function patchSettings(patch: SettingsPatch, actorUserId?: string): Promise<FaceSettingsView> {
  const current = await getSettings();
  const next = { ...current, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) } as FaceSettingsView;
  const between = (k: keyof SettingsPatch, v: number, lo: number, hi: number) => {
    if (!Number.isFinite(v) || v < lo || v > hi) throw new ValidationError(`${k} must be between ${lo} and ${hi}`);
  };
  between("similarity", next.similarity, 0.1, 0.99);
  between("loginSimilarity", next.loginSimilarity, 0.3, 0.95);
  between("margin", next.margin, 0, 0.5);
  between("framesWindow", next.framesWindow, 1, 30);
  between("framesNeeded", next.framesNeeded, 1, next.framesWindow);
  between("libraryDays", next.libraryDays, 1, 60);
  if (!Number.isInteger(next.framesNeeded) || !Number.isInteger(next.framesWindow) || !Number.isInteger(next.libraryDays)) {
    throw new ValidationError("framesNeeded, framesWindow and libraryDays must be whole numbers");
  }
  if (next.modelVersion.length > 64) throw new ValidationError("modelVersion is too long");
  if (!next.loginModelVersion.trim() || next.loginModelVersion.length > 64) throw new ValidationError("loginModelVersion must be 1 to 64 characters");
  if (!(DESK_MARKING as readonly string[]).includes(next.deskMarking)) throw new ValidationError("deskMarking must be card, face or card_or_face");
  if (!next.noticeVersion.trim() || next.noticeVersion.length > 32) throw new ValidationError("noticeVersion must be 1 to 32 characters");

  const { updatedAt: _u, ...data } = next;
  await prisma.faceSettings.upsert({ where: { id: "default" }, create: { id: "default", ...data }, update: data });
  await recordAudit({ action: "face.settings", actorUserId, detail: { ...patch } });
  return getSettings();
}

// ---- The sync counter ------------------------------------------------------------

/**
 * The next sync sequence number. The counter row is locked until the calling
 * transaction ends, so writers are ordered and a seq is never visible before
 * every lower seq is (a kiosk cursor can never skip a row).
 */
export async function nextSeq(tx: Prisma.TransactionClient): Promise<number> {
  const rows = await tx.$queryRaw<{ n: number }[]>`
    INSERT INTO "FaceCounter" ("id", "n") VALUES ('default', 1)
    ON CONFLICT ("id") DO UPDATE SET "n" = "FaceCounter"."n" + 1
    RETURNING "n"`;
  return Number(rows[0].n);
}

/** Highest seq of a tombstone that has been pruned; a kiosk behind it must download everything again. */
export async function prunedUpTo(db: Db = prisma): Promise<number> {
  const row = await db.faceCounter.findUnique({ where: { id: "pruned" } });
  return row?.n ?? 0;
}

export async function counterNow(db: Db = prisma): Promise<number> {
  const row = await db.faceCounter.findUnique({ where: { id: "default" } });
  return row?.n ?? 0;
}

// ---- Fingerprints -----------------------------------------------------------------

/** Vector lengths accepted: SFace (128) and the second-opinion slot (512). */
export const FACE_DIMS = [128, 512] as const;
export const MAX_TEMPLATES = 5;

/** Float32 to IEEE half (round to nearest). Values here are unit-length, far from the half range limits. */
function toHalf(v: number): number {
  const f = new Float32Array([v]);
  const x = new Uint32Array(f.buffer)[0];
  const sign = (x >>> 16) & 0x8000;
  let exp = ((x >>> 23) & 0xff) - 112;
  let mant = x & 0x7fffff;
  if (exp <= 0) {
    if (exp < -10) return sign;
    mant = (mant | 0x800000) >> (1 - exp);
    return sign | ((mant + 0x1000) >> 13);
  }
  mant += 0x1000;
  if (mant & 0x800000) {
    mant = 0;
    exp += 1;
  }
  if (exp >= 31) return sign | 0x7c00;
  return sign | (exp << 10) | (mant >> 13);
}

function fromHalf(h: number): number {
  const s = h & 0x8000 ? -1 : 1;
  const e = (h >> 10) & 0x1f;
  const m = h & 0x3ff;
  if (e === 0) return s * m * 2 ** -24;
  if (e === 31) return m ? NaN : s * Infinity;
  return s * (1 + m / 1024) * 2 ** (e - 15);
}

export type Dtype = "f16" | "f32";

/** One fingerprint sent as base64 of little-endian float16 or float32, checked and made unit length. */
export function decodeVector(b64: string, dtype: Dtype, dims: number): Float32Array {
  const bytes = Buffer.from(b64, "base64");
  const width = dtype === "f16" ? 2 : 4;
  if (bytes.length !== dims * width) {
    throw new ValidationError(`Each fingerprint must hold ${dims} ${dtype} numbers (${dims * width} bytes); got ${bytes.length} bytes`);
  }
  const out = new Float32Array(dims);
  for (let i = 0; i < dims; i++) out[i] = dtype === "f16" ? fromHalf(bytes.readUInt16LE(i * 2)) : bytes.readFloatLE(i * 4);
  let norm = 0;
  for (const v of out) {
    if (!Number.isFinite(v)) throw new ValidationError("A fingerprint holds a number that is not finite");
    norm += v * v;
  }
  norm = Math.sqrt(norm);
  if (norm < 1e-6) throw new ValidationError("A fingerprint is all zeros");
  for (let i = 0; i < dims; i++) out[i] /= norm;
  return out;
}

/** The vector length a base64 fingerprint implies, or null if it fits none. */
export function dimsOf(b64: string, dtype: Dtype): number | null {
  const n = Buffer.from(b64, "base64").length / (dtype === "f16" ? 2 : 4);
  return (FACE_DIMS as readonly number[]).includes(n) ? n : null;
}

/** Packed plain form: [u16 dims][u8 count][count × dims × float16 LE]. */
export function packTemplates(vectors: Float32Array[]): Buffer {
  const dims = vectors[0].length;
  const out = Buffer.alloc(3 + vectors.length * dims * 2);
  out.writeUInt16LE(dims, 0);
  out.writeUInt8(vectors.length, 2);
  let at = 3;
  for (const v of vectors) for (const x of v) at = out.writeUInt16LE(toHalf(x), at);
  return out;
}

export function unpackTemplates(plain: Buffer): Float32Array[] {
  const dims = plain.readUInt16LE(0);
  const count = plain.readUInt8(2);
  const out: Float32Array[] = [];
  let at = 3;
  for (let c = 0; c < count; c++) {
    const v = new Float32Array(dims);
    for (let i = 0; i < dims; i++, at += 2) v[i] = fromHalf(plain.readUInt16LE(at));
    out.push(v);
  }
  return out;
}


/** Additional data bound into a seal, so a sealed blob only opens on its own row. */
export const sealContext = (subjectType: FaceSubject, subjectId: string, modelVersion: string) =>
  `face:${subjectType}:${subjectId}:${modelVersion}`;

/** Sealed bytes in the shape Prisma's Bytes column takes. */
export const seal = (plain: Buffer, ctx: string): Uint8Array<ArrayBuffer> => new Uint8Array(sealFace(plain, ctx));
export const unseal = (sealed: Buffer | Uint8Array, ctx: string) => unsealFace(Buffer.from(sealed), ctx);

export function cosine(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

// ---- Taking enrolments away -------------------------------------------------------

export type RevokeWhy = "left" | "removed" | "withdrawn" | "account off";

/**
 * Revoke every live enrolment of one teacher: the fingerprints are emptied and
 * the row stays as a tombstone with a new seq, so kiosks learn to forget them.
 * Takes the caller's transaction so it commits or fails with the change that
 * caused it (a teacher deleted, an account switched off).
 */
export async function revokeForTeacher(teacherId: string, why: RevokeWhy, tx?: Prisma.TransactionClient): Promise<number> {
  const run = async (db: Prisma.TransactionClient) => {
    const live = await db.faceEnrolment.findMany({
      where: { subjectType: "TEACHER", subjectId: teacherId, revokedAt: null },
      select: { id: true },
    });
    const now = new Date();
    for (const e of live) {
      const seq = await nextSeq(db);
      await db.faceEnrolment.update({
        where: { id: e.id },
        data: { templates: Buffer.alloc(0), templateCount: 0, revokedAt: now, revokedWhy: why, seq },
      });
    }
    return live.length;
  };
  return tx ? run(tx) : prisma.$transaction(run);
}

/**
 * Revoke enrolments whose teacher is gone or whose account is switched off,
 * then prune tombstones older than the library lifetime. Run at server start
 * and every few hours; the hooks in deleteTeacher and deactivateUser do the
 * same at once, this catches anything they missed.
 */
export async function sweepOrphans(now = new Date()): Promise<{ revoked: number; pruned: number }> {
  const live = await prisma.faceEnrolment.findMany({
    where: { subjectType: "TEACHER", revokedAt: null },
    select: { subjectId: true },
    distinct: ["subjectId"],
  });
  const ids = live.map((e) => e.subjectId);
  const teachers = await prisma.teacher.findMany({
    where: { id: { in: ids } },
    select: { id: true, status: true, account: { select: { user: { select: { isActive: true } } } } },
  });
  const byId = new Map(teachers.map((t) => [t.id, t]));
  let revoked = 0;
  for (const id of ids) {
    const t = byId.get(id);
    const why: RevokeWhy | null = !t || t.status === "LEFT" ? "left" : t.account && !t.account.user.isActive ? "account off" : null;
    if (!why) continue;
    const n = await revokeForTeacher(id, why);
    revoked += n;
    if (n) await recordAudit({ action: "face.revoke", targetType: "teacher", targetId: id, detail: { why, by: "sweep", enrolments: n } });
  }
  const pruned = await pruneTombstones(now);
  return { revoked, pruned };
}

/**
 * Delete tombstones older than the library lifetime: any kiosk that could
 * still hold those people has wiped its library by now. The highest seq
 * pruned is kept, so a kiosk whose cursor is behind it is told to start over.
 */
export async function pruneTombstones(now = new Date()): Promise<number> {
  const { libraryDays } = await getSettings();
  const cutoff = new Date(now.getTime() - libraryDays * 24 * 60 * 60 * 1000);
  return prisma.$transaction(async (tx) => {
    const old = await tx.faceEnrolment.aggregate({
      where: { revokedAt: { lt: cutoff } },
      _max: { seq: true },
      _count: true,
    });
    if (!old._count) return 0;
    const top = old._max.seq ?? 0;
    await tx.$executeRaw`
      INSERT INTO "FaceCounter" ("id", "n") VALUES ('pruned', ${top})
      ON CONFLICT ("id") DO UPDATE SET "n" = GREATEST("FaceCounter"."n", ${top})`;
    const { count } = await tx.faceEnrolment.deleteMany({ where: { revokedAt: { lt: cutoff } } });
    return count;
  });
}

/** Sweep once now and then every `everyMs` (default 6 hours). Returns a stop function. */
export function startFaceSweeps(everyMs = 6 * 60 * 60 * 1000): () => void {
  const run = () => {
    sweepOrphans()
      .then((r) => {
        if (r.revoked || r.pruned) log.info("face.sweep", `Face sweep: ${r.revoked} enrolment(s) revoked, ${r.pruned} old tombstone(s) pruned`, r);
      })
      .catch((e) => log.error("face.sweep_failed", "The face enrolment sweep failed", e));
    sweepFaceLogins()
      .then((r) => {
        if (r.revoked) log.info("face.sweep", `Face sign-in sweep: ${r.revoked} item(s) revoked`, r);
      })
      .catch((e) => log.error("face.sweep_failed", "The face sign-in sweep failed", e));
  };
  run();
  const timer = setInterval(run, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
