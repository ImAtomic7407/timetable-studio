import { createHash, createPublicKey, randomBytes, verify as cryptoVerify } from "node:crypto";
import { prisma } from "../db/client.js";
import { currentFaceKeyId } from "../auth/faceKey.js";
import { defaultPasswordFor, verifyPassword } from "../auth/password.js";
import { generateToken, hashToken, sessionExpiry } from "../auth/tokens.js";
import { recordAudit } from "./audit.js";
import { ConflictError, ForbiddenError, NotFoundError, ServiceError, ValidationError } from "./errors.js";
import { notify } from "./notifications.js";
import { permissionSet, toSafeUser, type AuthContext, type LoginResult } from "./auth.js";
import { decodeVector, getSettings, packTemplates, seal, unpackTemplates, unseal, type Dtype } from "./face.js";
import {
  LOGIN_DIMS,
  MAX_DEVICES,
  MAX_PROBES,
  MIN_PROBES,
  decide,
  faceSigninBlock,
  looksCopied,
  revokeFaceLogin,
  scoreProbes,
  type Scored,
} from "./faceLoginCore.js";

/**
 * Face SIGN-IN for staff (design: docs/design-face-login.md).
 *
 * The browser finds the face and makes the 512-number template; no picture
 * ever arrives here. The decision is made HERE: the browser sends 3 to 5
 * templates signed with a key that never leaves that browser, and this file
 * compares them with the person's sealed templates. Nothing in this file
 * logs, audits or returns a template, a signature or a score to the caller.
 */

const MINUTE = 60 * 1000;
const NONCE_MS = 60 * 1000;
const MAX_NONCES = 5000;
/** A device with this many wrong faces inside the window is locked for LOCK_MS. */
const MAX_FAILS = 8;
const FAIL_WINDOW_MS = 10 * MINUTE;
const LOCK_MS = 10 * MINUTE;
/** This many lockouts in a day and the device is forgotten for good. */
const MAX_LOCKOUTS = 3;
const DAY = 24 * 60 * MINUTE;
/** Registering: tries (kept or refused) per person per hour. */
const MAX_REGISTRATIONS_PER_HOUR = 5;
const MAX_REFUSED_PER_HOUR = 10;

const OTHER_WAY = "Sign in with your username and password or your card.";

/** Every way a face sign-in can fail looks the same to the caller: no hint of which part failed, who is registered, or how close it was. */
function refused() {
  return new ServiceError(`Your face was not recognised. ${OTHER_WAY}`, 401, "face_refused");
}

/** No usable FACE key: a clean answer pointing to another way in, never a 500 naming the key. */
function assertAvailable() {
  try {
    currentFaceKeyId();
  } catch {
    throw new ServiceError(`Face sign-in is not available right now. ${OTHER_WAY}`, 503, "face_unavailable");
  }
}

export async function getInfo(): Promise<{ available: boolean; modelVersion: string }> {
  let available = true;
  try {
    currentFaceKeyId();
  } catch {
    available = false;
  }
  const s = await getSettings();
  return { available, modelVersion: s.loginModelVersion };
}

// ---- One-time challenges ------------------------------------------------------------

const nonces = new Map<string, number>();

/** For tests. */
export function resetChallenges() {
  nonces.clear();
}

/** A nonce good for one try within a minute. In memory: a restart simply makes the browser ask again. */
export function issueChallenge(now = Date.now()): { nonce: string; expiresAt: string } {
  assertAvailable();
  for (const [n, exp] of nonces) if (exp <= now) nonces.delete(n);
  while (nonces.size >= MAX_NONCES) nonces.delete(nonces.keys().next().value!);
  const nonce = randomBytes(24).toString("base64url");
  const exp = now + NONCE_MS;
  nonces.set(nonce, exp);
  return { nonce, expiresAt: new Date(exp).toISOString() };
}

/** Burn a nonce: true only the first time, and only before it expires. Whatever the outcome of the try, it is spent. */
function burn(nonce: string, now = Date.now()): boolean {
  const exp = nonces.get(nonce);
  nonces.delete(nonce);
  return exp !== undefined && exp > now;
}

/**
 * What a device signs: the nonce, its own id and a hash of the exact templates
 * sent, so a captured request can be neither replayed nor given other faces.
 * The app builds the same bytes (features/face/deviceKey.ts).
 */
export function signedMessage(nonce: string, deviceId: string, templates: string[]): Buffer {
  const h = createHash("sha256");
  for (const t of templates) h.update(t).update("\n");
  return Buffer.from(`${nonce}|${deviceId}|${h.digest("hex")}`, "utf8");
}

/** ECDSA P-256 over SHA-256, signature as WebCrypto makes it (r || s). False on anything malformed. */
function signatureOk(publicKey: string, message: Buffer, signature: string): boolean {
  try {
    const key = createPublicKey({ key: Buffer.from(publicKey, "base64"), format: "der", type: "spki" });
    return cryptoVerify("sha256", message, { key, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64"));
  } catch {
    return false;
  }
}

/** A public key as sent by the browser, checked to be a P-256 key and returned in one canonical form. */
function canonicalPublicKey(b64: string): string {
  try {
    const key = createPublicKey({ key: Buffer.from(b64, "base64"), format: "der", type: "spki" });
    if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") throw new Error("not P-256");
    return key.export({ format: "der", type: "spki" }).toString("base64");
  } catch {
    throw new ValidationError("The device key is not a valid P-256 public key");
  }
}

// ---- Signing in ---------------------------------------------------------------------

export type FaceLoginInput = {
  nonce: string;
  modelVersion: string;
  dtype: Dtype;
  /** 3 to 5 templates, base64. */
  templates: string[];
  /** One entry per device key this browser holds (a shared PC holds one per person). */
  attempts: { deviceId: string; signature: string }[];
};

function decodeProbes(templates: string[], dtype: Dtype): Float32Array[] {
  if (templates.length < MIN_PROBES || templates.length > MAX_PROBES) {
    throw new ValidationError(`Send ${MIN_PROBES} to ${MAX_PROBES} face templates`);
  }
  return templates.map((t) => decodeVector(t, dtype, LOGIN_DIMS));
}

/**
 * Atomic: one UPDATE ... SET failures = failures + 1 decides it, so twenty
 * parallel wrong tries count twenty. Returns true when this try locked the device.
 */
async function recordFailure(deviceId: string, now: Date): Promise<void> {
  // A window that has run out starts afresh. Only one request can win this
  // (the WHERE is re-checked once the row lock is held).
  await prisma.faceLoginDevice.updateMany({
    where: { id: deviceId, OR: [{ failWindowStart: null }, { failWindowStart: { lt: new Date(now.getTime() - FAIL_WINDOW_MS) } }] },
    data: { failures: 0, failWindowStart: now },
  });
  const row = await prisma.faceLoginDevice.update({ where: { id: deviceId }, data: { failures: { increment: 1 } }, select: { failures: true } });
  if (row.failures !== MAX_FAILS) return; // exactly one request crosses the line
  await prisma.faceLoginDevice.updateMany({
    where: { id: deviceId, OR: [{ lockoutsSince: null }, { lockoutsSince: { lt: new Date(now.getTime() - DAY) } }] },
    data: { lockouts: 0, lockoutsSince: now },
  });
  const locked = await prisma.faceLoginDevice.update({
    where: { id: deviceId },
    data: { lockouts: { increment: 1 }, lockedUntil: new Date(now.getTime() + LOCK_MS) },
    select: { lockouts: true, userId: true },
  });
  if (locked.lockouts >= MAX_LOCKOUTS) {
    await prisma.faceLoginDevice.updateMany({ where: { id: deviceId, revokedAt: null }, data: { revokedAt: now, revokedWhy: "too many wrong faces" } });
    await recordAudit({ action: "face_login_device_remove", targetType: "user", targetId: locked.userId, detail: { deviceId, why: "lockouts" } });
  }
}

const withAccess = { user: { include: { role: { include: { permissions: true } }, teacherAccount: { include: { teacher: { select: { employeeCode: true } } } } } } } as const;

/**
 * Sign in by face. Candidates are only the people whose device key signed this
 * very try (one to a few); the middle best-match over the probes must reach
 * the sign-in similarity and, with several candidates, beat the next by the
 * margin. Every failure is the same 401.
 */
export async function faceLogin(input: FaceLoginInput): Promise<LoginResult> {
  assertAvailable();
  const settings = await getSettings();
  if (input.modelVersion !== settings.loginModelVersion) {
    throw new ValidationError("This page is out of date. Refresh it and try again.");
  }
  const ids = [...new Set(input.attempts.map((a) => a.deviceId))];
  if (!ids.length || ids.length > 8 || ids.length !== input.attempts.length) throw new ValidationError("Send 1 to 8 different devices");
  const probes = decodeProbes(input.templates, input.dtype);
  if (!burn(input.nonce)) {
    await recordAudit({ action: "face_login_failed", detail: { reason: "challenge" } });
    throw refused();
  }

  const now = new Date();
  const devices = await prisma.faceLoginDevice.findMany({ where: { id: { in: ids }, revokedAt: null }, include: withAccess });
  const sig = new Map(input.attempts.map((a) => [a.deviceId, a.signature]));
  const signed = devices.filter(
    (d) => (!d.lockedUntil || d.lockedUntil <= now) && signatureOk(d.publicKey, signedMessage(input.nonce, d.id, input.templates), sig.get(d.id) ?? ""),
  );

  // One candidate per person, and only those who may use face sign-in at all.
  const candidates = new Map<string, (typeof signed)[number]["user"]>();
  for (const d of signed) {
    const u = d.user;
    if (!u.isActive || faceSigninBlock(u.role, u.role.permissions.map((p) => p.permissionKey))) continue;
    candidates.set(u.id, u);
  }

  // Probes that repeat each other or a stored face were copied, not seen by a camera.
  let copied = looksCopied(probes);
  const scored: Scored[] = [];
  for (const userId of copied ? [] : candidates.keys()) {
    const row = await prisma.faceLogin.findUnique({ where: { userId_modelVersion: { userId, modelVersion: input.modelVersion } } });
    if (!row || row.revokedAt || row.templateCount === 0) continue;
    let stored: Float32Array[];
    try {
      stored = unpackTemplates(unseal(row.templates, loginContext(userId, input.modelVersion)));
    } catch {
      // A row that will not open (wrong key) never matches.
      continue;
    }
    if (looksCopied(probes, stored)) {
      copied = true;
      break;
    }
    scored.push({ userId, score: scoreProbes(probes, stored) });
  }

  const winner = copied ? null : decide(scored, settings.loginSimilarity, settings.margin);
  if (!winner) {
    await Promise.all(signed.map((d) => recordFailure(d.id, now)));
    // The score is kept for the pilot's threshold check (rounded); it is never sent back.
    const best = scored.length ? Math.max(...scored.map((s) => s.score)) : null;
    await recordAudit({
      action: "face_login_failed",
      targetType: signed.length === 1 ? "user" : null,
      targetId: signed.length === 1 ? signed[0].userId : null,
      detail: { reason: copied ? "copied" : scored.length ? "no_match" : "no_candidate", devices: signed.length, ...(best === null ? {} : { best: Math.round(best * 100) / 100 }) },
    });
    throw refused();
  }

  const user = candidates.get(winner.userId)!;
  const token = generateToken();
  await prisma.session.create({ data: { tokenHash: hashToken(token), userId: user.id, method: "face", expiresAt: sessionExpiry() } });
  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: now } });
  await prisma.faceLogin.update({ where: { userId_modelVersion: { userId: user.id, modelVersion: input.modelVersion } }, data: { lastUsedAt: now } });
  await prisma.faceLoginDevice.updateMany({
    where: { userId: user.id, id: { in: signed.filter((d) => d.userId === user.id).map((d) => d.id) } },
    data: { lastUsedAt: now, failures: 0, failWindowStart: null },
  });
  await recordAudit({
    action: "face_login",
    actorUserId: user.id,
    targetType: "user",
    targetId: user.id,
    detail: { score: Math.round(winner.score * 100) / 100 },
  });
  return { token, user: toSafeUser(user), permissions: [...permissionSet(user)] };
}

/** Additional data that ties a sealed face to its own person and model. */
export const loginContext = (userId: string, modelVersion: string) => `login:${userId}:${modelVersion}`;

// ---- Registering, looking, removing ---------------------------------------------------

export type RegisterInput = {
  password: string;
  modelVersion: string;
  dtype: Dtype;
  templates: string[];
  quality: number;
  noticeVersion: string;
  consent: true;
  deviceLabel: string;
  /** SPKI of the ECDSA P-256 key the browser made for itself, base64. */
  publicKey: string;
};

export type OwnStatus = {
  available: boolean;
  /** Why this account cannot use it, or null. */
  blockedBecause: string | null;
  /** The password is still the one an administrator hands out; change it first. */
  defaultPassword: boolean;
  registered: boolean;
  modelVersion: string;
  noticeVersion: string;
  devices: { id: string; label: string; createdAt: string; lastUsedAt: string | null }[];
};

async function userPlus(userId: string) {
  return prisma.user.findUnique({ where: { id: userId }, include: { role: { include: { permissions: true } } } });
}

export async function getOwnStatus(ctx: AuthContext): Promise<OwnStatus> {
  const info = await getInfo();
  const settings = await getSettings();
  const user = await userPlus(ctx.user.id);
  if (!user) throw new NotFoundError("User", ctx.user.id);
  const [face, devices, isDefault] = await Promise.all([
    prisma.faceLogin.findUnique({ where: { userId_modelVersion: { userId: user.id, modelVersion: settings.loginModelVersion } } }),
    prisma.faceLoginDevice.findMany({ where: { userId: user.id, revokedAt: null }, orderBy: { createdAt: "asc" } }),
    user.mustChangePassword || verifyPassword(defaultPasswordFor(user.username), user.passwordHash),
  ]);
  return {
    available: info.available,
    blockedBecause: faceSigninBlock(user.role, user.role.permissions.map((p) => p.permissionKey)),
    defaultPassword: isDefault,
    registered: Boolean(face && !face.revokedAt && devices.length),
    modelVersion: settings.loginModelVersion,
    noticeVersion: settings.noticeVersion,
    devices: devices.map((d) => ({ id: d.id, label: d.label, createdAt: d.createdAt.toISOString(), lastUsedAt: d.lastUsedAt?.toISOString() ?? null })),
  };
}

/**
 * Register this person's face on this browser. Needs the current password
 * (a face is not a secret, so a hand-over password or a borrowed session must
 * not be enough), a ticked consent, and refuses under a reset password, while
 * viewing as someone else, and for accounts that may not use it.
 */
export async function registerFace(ctx: AuthContext, input: RegisterInput): Promise<{ deviceId: string }> {
  assertAvailable();
  if (ctx.session.actorUserId) throw new ForbiddenError("Stop viewing as someone else before registering a face");
  const user = await userPlus(ctx.user.id);
  if (!user || !user.isActive) throw new ForbiddenError();
  const block = faceSigninBlock(user.role, user.role.permissions.map((p) => p.permissionKey));
  if (block) throw new ForbiddenError(block);

  const hourAgo = new Date(Date.now() - 60 * MINUTE);
  const [given, turnedAway] = await Promise.all([
    prisma.faceLoginConsent.count({ where: { userId: user.id, action: "given", at: { gte: hourAgo } } }),
    prisma.auditLog.count({ where: { action: "face_login_register_refused", targetId: user.id, createdAt: { gte: hourAgo } } }),
  ]);
  if (given >= MAX_REGISTRATIONS_PER_HOUR || turnedAway >= MAX_REFUSED_PER_HOUR) {
    throw new ServiceError("Too many tries to register a face. Wait an hour and try again.", 429, "rate_limited");
  }
  const refuse = async (why: string, message: string, extra: Record<string, string> = {}) => {
    await recordAudit({ action: "face_login_register_refused", actorUserId: user.id, targetType: "user", targetId: user.id, detail: { why, ...extra } });
    throw new ValidationError(message);
  };

  if (!(await verifyPassword(input.password, user.passwordHash))) return refuse("password", "The password is not right");
  if (user.mustChangePassword || await verifyPassword(defaultPasswordFor(user.username), user.passwordHash)) {
    return refuse("default_password", "Choose a new password first, then register your face.");
  }

  return storeFace(user, input, user.id);
}

type FaceSubject = NonNullable<Awaited<ReturnType<typeof userPlus>>>;

/**
 * What both ways of registering share: check the templates, refuse a face that is
 * already another account's, then seal and store it with this browser's key.
 * `actorId` is the person at the keyboard: the account itself, or an administrator.
 */
async function storeFace(user: FaceSubject, input: Omit<RegisterInput, "password">, actorId: string, replacing = false): Promise<{ deviceId: string }> {
  const byAdmin = actorId !== user.id;
  const settings = await getSettings();
  if (input.modelVersion !== settings.loginModelVersion) throw new ValidationError("This page is out of date. Refresh it and try again.");
  if (!Number.isFinite(input.quality) || input.quality < 0 || input.quality > 1) throw new ValidationError("quality must be between 0 and 1");
  const vectors = decodeProbes(input.templates, input.dtype);
  const publicKey = canonicalPublicKey(input.publicKey);
  const label = input.deviceLabel.trim().slice(0, 60) || "This computer";

  // Another person's face this close is almost certainly a mistake or a try at
  // blocking them: refuse, say nothing about who, and tell the people who manage accounts.
  const others = await prisma.faceLogin.findMany({
    where: { modelVersion: input.modelVersion, revokedAt: null, NOT: { userId: user.id } },
    select: { userId: true, templates: true },
  });
  for (const o of others) {
    let stored: Float32Array[];
    try {
      stored = unpackTemplates(unseal(o.templates, loginContext(o.userId, input.modelVersion)));
    } catch {
      continue;
    }
    if (scoreProbes(vectors, stored) >= settings.loginSimilarity) {
      await recordAudit({
        action: "face_login_register_refused",
        actorUserId: actorId,
        targetType: "user",
        targetId: user.id,
        detail: { why: "look_alike", otherUserId: o.userId, byAdministrator: byAdmin },
      });
      const managers = await prisma.user.findMany({
        where: { isActive: true, role: { permissions: { some: { permissionKey: "users.manage" } } } },
        select: { id: true },
      });
      await notify(managers.map((m) => m.id), {
        kind: "faceLogin.clash",
        title: "A face could not be registered",
        body: byAdmin
          ? `A face scanned for ${user.name} is already registered for another account.`
          : `${user.name} tried to register a face that is already registered for another account.`,
        link: "/users",
      });
      throw new ConflictError("This face is already registered for another account. Ask the person who manages accounts.");
    }
  }

  const deviceId = await prisma.$transaction(async (tx) => {
    const now = new Date();
    const data = {
      templates: seal(packTemplates(vectors), loginContext(user.id, input.modelVersion)),
      templateCount: vectors.length,
      quality: input.quality,
      revokedAt: null,
      revokedWhy: null,
    };
    await tx.faceLogin.upsert({
      where: { userId_modelVersion: { userId: user.id, modelVersion: input.modelVersion } },
      create: { userId: user.id, modelVersion: input.modelVersion, ...data },
      update: data,
    });
    const live = await tx.faceLoginDevice.findMany({ where: { userId: user.id, revokedAt: null } });
    const same = live.find((d) => d.publicKey === publicKey);
    let id: string;
    if (same) {
      await tx.faceLoginDevice.update({ where: { id: same.id }, data: { label, failures: 0, failWindowStart: null, lockedUntil: null } });
      id = same.id;
    } else {
      if (live.length >= MAX_DEVICES) throw new ConflictError(`You can use face sign-in on ${MAX_DEVICES} computers at most. Forget one first.`);
      id = (await tx.faceLoginDevice.create({ data: { userId: user.id, publicKey, label }, select: { id: true } })).id;
    }
    await tx.faceLoginConsent.create({ data: { userId: user.id, action: "given", noticeVersion: input.noticeVersion, deviceId: id, at: now } });
    return id;
  });

  await recordAudit({ action: "face_login_register", actorUserId: actorId, targetType: "user", targetId: user.id, detail: { deviceId, byAdministrator: byAdmin, replaced: replacing } });
  await notify([user.id], {
    kind: "faceLogin.registered",
    title: replacing ? "Your face was changed" : "Face sign-in set up",
    body: byAdmin
      ? replacing
        ? `The developer changed the face on your account, on "${label}". If this was not expected, tell the office.`
        : `The developer set up face sign-in for you on "${label}". If this was not expected, tell the office.`
      : `Your face can now sign you in on "${label}". If this was not you, change your password.`,
    link: "/settings",
  });
  return { deviceId };
}

/** What the developer sends to set a person's face: their own password confirms it. */
export type RegisterForInput = Omit<RegisterInput, "password"> & { adminPassword: string };

/** Enough for a morning of setting up a whole staff room, not for a script. */
const MAX_SCANS_PER_ADMIN_PER_HOUR = 60;

/**
 * The developer (the system role, nobody else) sets or changes the face on a staff
 * account directly, like issuing a card: their own password confirms it, the person's
 * is not asked for, and a face already there is replaced. The face is tied to the key
 * of the computer doing the scan, and any computer the person already set up keeps
 * working with the new face. The person and every other account manager are told,
 * the consent row says who did it, and the audit log names who.
 */
export async function registerFaceFor(ctx: AuthContext, userId: string, input: RegisterForInput): Promise<{ deviceId: string }> {
  assertAvailable();
  if (ctx.session.actorUserId) throw new ForbiddenError("Stop viewing as someone else before scanning a face");
  const admin = await userPlus(ctx.user.id);
  if (!admin || !admin.isActive) throw new ForbiddenError();
  if (!admin.role.isSystem) throw new ForbiddenError("Only the developer can set someone's face.");
  if (admin.id === userId) throw new ForbiddenError("Use “Sign in with my face” for your own account.");
  const user = await userPlus(userId);
  if (!user) throw new NotFoundError("User", userId);
  if (!user.isActive) throw new ConflictError("This account is switched off.");
  const block = faceSigninBlock(user.role, user.role.permissions.map((p) => p.permissionKey));
  if (block) throw new ForbiddenError(block);

  const hourAgo = new Date(Date.now() - 60 * MINUTE);
  const [given, turnedAway, byThisAdmin] = await Promise.all([
    prisma.faceLoginConsent.count({ where: { userId: user.id, action: "given", at: { gte: hourAgo } } }),
    prisma.auditLog.count({ where: { action: "face_login_register_refused", targetId: user.id, createdAt: { gte: hourAgo } } }),
    prisma.auditLog.count({ where: { action: "face_login_register", actorUserId: admin.id, createdAt: { gte: hourAgo } } }),
  ]);
  if (given >= MAX_REGISTRATIONS_PER_HOUR || turnedAway >= MAX_REFUSED_PER_HOUR || byThisAdmin >= MAX_SCANS_PER_ADMIN_PER_HOUR) {
    throw new ServiceError("Too many tries to scan faces. Wait an hour and try again.", 429, "rate_limited");
  }
  const refuse = async (why: string, message: string, kind: "validation" | "conflict" = "validation") => {
    await recordAudit({ action: "face_login_register_refused", actorUserId: admin.id, targetType: "user", targetId: user.id, detail: { why, byAdministrator: true } });
    throw kind === "conflict" ? new ConflictError(message) : new ValidationError(message);
  };

  if (!(await verifyPassword(input.adminPassword, admin.passwordHash))) return refuse("admin_password", "Your password is not right");

  const settings = await getSettings();
  const theirs = await prisma.faceLogin.findUnique({
    where: { userId_modelVersion: { userId: user.id, modelVersion: settings.loginModelVersion } },
  });
  const replacing = Boolean(theirs && !theirs.revokedAt);

  // The developer's own face must not end up on someone else's account.
  const vectors = decodeProbes(input.templates, input.dtype);
  const own = await prisma.faceLogin.findUnique({ where: { userId_modelVersion: { userId: admin.id, modelVersion: settings.loginModelVersion } } });
  if (own && !own.revokedAt) {
    let stored: Float32Array[] = [];
    try {
      stored = unpackTemplates(unseal(own.templates, loginContext(admin.id, settings.loginModelVersion)));
    } catch {
      /* an unreadable face of the administrator's is simply not compared */
    }
    if (stored.length && scoreProbes(vectors, stored) >= settings.loginSimilarity) {
      return refuse("scan_is_the_administrator", `This looks like you, not ${user.name}. The person must be in front of the camera.`);
    }
  }

  const result = await storeFace(user, { ...input, noticeVersion: `${input.noticeVersion};by-admin:${admin.id}` }, admin.id, replacing);

  const managers = await prisma.user.findMany({
    where: { isActive: true, NOT: { id: { in: [admin.id, user.id] } }, role: { permissions: { some: { permissionKey: "users.manage" } } } },
    select: { id: true },
  });
  await notify(managers.map((m) => m.id), {
    kind: "faceLogin.registeredByAdmin",
    title: replacing ? "A face was changed on an account" : "A face was scanned for an account",
    body: `${admin.name} ${replacing ? "changed the face" : "set up face sign-in"} for ${user.name} on "${input.deviceLabel.trim().slice(0, 60)}".`,
    link: "/users",
  });
  return result;
}

/** Remove a person's face sign-in entirely. `by` is who did it (themselves, or an administrator). */
async function removeFor(userId: string, by: string, why: string): Promise<boolean> {
  const n = await prisma.$transaction(async (tx) => {
    const r = await revokeFaceLogin(userId, why, tx);
    if (r.faces || r.devices) await tx.faceLoginConsent.create({ data: { userId, action: "withdrawn", noticeVersion: "-" } });
    return r;
  });
  if (!n.faces && !n.devices) return false;
  await recordAudit({ action: "face_login_remove", actorUserId: by, targetType: "user", targetId: userId, detail: { why } });
  if (by !== userId) {
    await notify([userId], { kind: "faceLogin.removed", title: "Face sign-in removed", body: "An administrator removed your face sign-in.", link: "/settings" });
  }
  return true;
}

export async function removeOwnFace(ctx: AuthContext): Promise<void> {
  if (ctx.session.actorUserId) throw new ForbiddenError("Stop viewing as someone else first");
  await removeFor(ctx.user.id, ctx.user.id, "removed");
}

/** For the person who manages accounts (route: users.manage). */
export async function removeFaceOf(userId: string, actorUserId: string): Promise<void> {
  if (!(await prisma.user.findUnique({ where: { id: userId }, select: { id: true } }))) throw new NotFoundError("User", userId);
  await removeFor(userId, actorUserId, "removed by administrator");
}

/** Forget one computer. The last one going takes the stored face with it. */
export async function removeOwnDevice(ctx: AuthContext, deviceId: string): Promise<void> {
  if (ctx.session.actorUserId) throw new ForbiddenError("Stop viewing as someone else first");
  const userId = ctx.user.id;
  const gone = await prisma.faceLoginDevice.updateMany({ where: { id: deviceId, userId, revokedAt: null }, data: { revokedAt: new Date(), revokedWhy: "forgotten" } });
  if (!gone.count) throw new NotFoundError("Device", deviceId);
  await recordAudit({ action: "face_login_device_remove", actorUserId: userId, targetType: "user", targetId: userId, detail: { deviceId } });
  const left = await prisma.faceLoginDevice.count({ where: { userId, revokedAt: null } });
  if (!left) await removeFor(userId, userId, "last device forgotten");
}

/** Who has face sign-in set up, for the Users page (route: users.manage). No templates. */
export async function listRegistered(): Promise<{ userId: string; devices: number; registeredAt: string }[]> {
  const settings = await getSettings();
  const faces = await prisma.faceLogin.findMany({ where: { modelVersion: settings.loginModelVersion, revokedAt: null }, select: { userId: true, updatedAt: true } });
  const counts = await prisma.faceLoginDevice.groupBy({ by: ["userId"], where: { revokedAt: null }, _count: true });
  const n = new Map(counts.map((c) => [c.userId, c._count]));
  return faces.filter((f) => n.get(f.userId)).map((f) => ({ userId: f.userId, devices: n.get(f.userId)!, registeredAt: f.updatedAt.toISOString() }));
}
