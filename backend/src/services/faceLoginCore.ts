import type { Prisma } from "@prisma/client";
import { prisma } from "../db/client.js";
import { recordAudit } from "./audit.js";

/**
 * Face SIGN-IN, the part with no sign-in flow in it: who may use it, how a
 * try is scored and decided, taking it away, and the retention sweep. Kept free
 * of auth.ts so password change and user switch-off can call it without an
 * import loop. Design: docs/design-face-login.md.
 */

export const LOGIN_DIMS = 512;
export const MIN_PROBES = 3;
export const MAX_PROBES = 5;
export const MAX_DEVICES = 10;
export const DEFAULT_LOGIN_MODEL = "auraface-v1";

const DAY = 24 * 60 * 60 * 1000;
/** A face stored for an older model is emptied this long after it stops being the current one. */
const OLD_MODEL_DAYS = 30;
/** A browser that has not signed in by face for this long is forgotten. */
const UNUSED_DEVICE_DAYS = 90;

/**
 * Why this account may not use face sign-in, or null when it may. `signin.face`
 * is the switch for every staff role, the developer role included (the owner's
 * call, 2026-10-08).
 */
export function faceSigninBlock(role: { key: string }, permissionKeys: Iterable<string>): string | null {
  const keys = new Set(permissionKeys);
  if (role.key === "student") return "Face sign-in is for staff accounts.";
  if (!keys.has("signin.face")) return "Face sign-in is not switched on for your role. Ask the person who manages accounts.";
  return null;
}

const dot = (a: Float32Array, b: Float32Array) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

/**
 * One try against one person's stored faces: each probe takes its best score
 * against any stored template, and the try scores the MIDDLE of those. One
 * blurry frame cannot spoil a real person's try, and one lucky frame cannot
 * carry a stranger. With an even count the lower middle is used.
 */
export function scoreProbes(probes: Float32Array[], stored: Float32Array[]): number {
  if (!probes.length || !stored.length) return -1;
  const best = probes.map((p) => Math.max(...stored.map((s) => dot(p, s)))).sort((a, b) => a - b);
  return best[(best.length - 1) >> 1];
}

/**
 * A live camera never gives the same fingerprint twice, nor exactly one that is
 * stored: light and movement change every frame. Probes that repeat each other,
 * or repeat a stored template, were copied, not seen, and are refused whatever
 * they match.
 */
export const COPY_SIMILARITY = 0.999;

export function looksCopied(probes: Float32Array[], stored: Float32Array[] = []): boolean {
  for (let i = 0; i < probes.length; i++) {
    for (let j = i + 1; j < probes.length; j++) if (dot(probes[i], probes[j]) >= COPY_SIMILARITY) return true;
    for (const s of stored) if (dot(probes[i], s) >= COPY_SIMILARITY) return true;
  }
  return false;
}

export type Scored = { userId: string; score: number };

/**
 * Who, if anyone, a try belongs to: the best score must reach `similarity` and,
 * when several people's devices signed, beat the next by `margin`.
 */
export function decide(scored: Scored[], similarity: number, margin: number): Scored | null {
  const sorted = [...scored].sort((a, b) => b.score - a.score);
  const top = sorted[0];
  if (!top || top.score < similarity) return null;
  if (sorted[1] && top.score - sorted[1].score < margin) return null;
  return top;
}

// ---- Taking face sign-in away -----------------------------------------------------

/**
 * End face sign-in for one person: every device forgotten, the stored face
 * emptied (the row stays so the history reads). Takes the caller's
 * transaction so it commits with the change that caused it: a password change
 * or reset, an account switched off.
 */
export async function revokeFaceLogin(userId: string, why: string, tx?: Prisma.TransactionClient): Promise<{ devices: number; faces: number }> {
  const run = async (db: Prisma.TransactionClient) => {
    const now = new Date();
    const devices = await db.faceLoginDevice.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now, revokedWhy: why } });
    const faces = await db.faceLogin.updateMany({
      where: { userId, revokedAt: null },
      data: { templates: Buffer.alloc(0), templateCount: 0, revokedAt: now, revokedWhy: why },
    });
    return { devices: devices.count, faces: faces.count };
  };
  return tx ? run(tx) : prisma.$transaction(run);
}

/**
 * Retention. Revokes the face of anyone whose account is off or whose role no
 * longer allows it, empties faces of an older model after a grace period, and
 * forgets devices and faces nobody uses. Run with the other face sweeps.
 */
export async function sweepFaceLogins(now = new Date()): Promise<{ revoked: number }> {
  let revoked = 0;
  const settings = await prisma.faceSettings.findUnique({ where: { id: "default" } });
  const model = settings?.loginModelVersion ?? DEFAULT_LOGIN_MODEL;

  const live = await prisma.faceLogin.findMany({
    where: { revokedAt: null },
    select: {
      userId: true,
      modelVersion: true,
      updatedAt: true,
      user: { select: { isActive: true, role: { select: { key: true, permissions: { select: { permissionKey: true } } } } } },
    },
  });
  const done = new Set<string>();
  for (const f of live) {
    let why: string | null = null;
    if (!f.user.isActive) why = "account off";
    else if (faceSigninBlock(f.user.role, f.user.role.permissions.map((p) => p.permissionKey))) why = "role changed";
    else if (f.modelVersion !== model && now.getTime() - f.updatedAt.getTime() > OLD_MODEL_DAYS * DAY) why = "old model";
    if (!why || done.has(f.userId)) continue;
    done.add(f.userId);
    const n = await revokeFaceLogin(f.userId, why);
    revoked += n.faces + n.devices;
    await recordAudit({ action: "face_login_remove", targetType: "user", targetId: f.userId, detail: { why, by: "sweep" } });
  }

  const cutoff = new Date(now.getTime() - UNUSED_DEVICE_DAYS * DAY);
  const stale = await prisma.faceLoginDevice.updateMany({
    where: { revokedAt: null, OR: [{ lastUsedAt: { lt: cutoff } }, { lastUsedAt: null, createdAt: { lt: cutoff } }] },
    data: { revokedAt: now, revokedWhy: "unused" },
  });
  revoked += stale.count;
  return { revoked };
}
