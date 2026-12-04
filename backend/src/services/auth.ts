import { prisma } from "../db/client.js";
import type { AccountKind } from "@prisma/client";
import { UnauthorizedError, ForbiddenError, NotFoundError, ValidationError } from "./errors.js";
import { recordAudit } from "./audit.js";
import { defaultPasswordFor, hashPassword, verifyPassword } from "../auth/password.js";
import { generateToken, hashToken, sessionExpiry, sessionExpiryFor } from "../auth/tokens.js";
import { birthAskFor, issueChallenge, rememberDevice, type BirthAsk } from "./birthCheck.js";
import { revokeFaceLogin } from "./faceLoginCore.js";
import { assertCanActOn } from "./access.js";

/**
 * Authentication: turning credentials into a session, and a session token back
 * into "who is acting and what may they do". Permission ENFORCEMENT is not here
 * — that is the HTTP middleware's job (requirePermission). This service only
 * establishes identity + the permission set; keeping it free of express means
 * it stays callable from tests and scripts.
 */

/** A user as safe to hand to a client — never the password hash. */
export type SafeUser = {
  id: string;
  username: string;
  name: string;
  isActive: boolean;
  kind: AccountKind;
  teacherId: string | null;
  teacherCode: string | null;
  lastLoginAt: Date | null;
  createdAt: Date;
  /** Until they choose their own password, the session can do nothing else. */
  mustChangePassword: boolean;
  /** "light", "dark" or "auto" (follow the device); see `setOwnTheme`. */
  theme: string;
  role: { id: string; key: string; name: string };
};

/** What the middleware attaches to a request once a token checks out. */
export type AuthContext = {
  /** The effective user — the impersonated target when impersonating. */
  user: SafeUser;
  permissions: Set<string>;
  session: { id: string; actorUserId: string | null; method: string };
};

// The include needed to build a SafeUser + its permission set in one query.
export const userWithAccess = {
  role: { include: { permissions: true } },
  teacherAccount: { include: { teacher: { select: { employeeCode: true } } } },
} as const;

type UserRow = {
  id: string; username: string; name: string; isActive: boolean;
  kind: AccountKind;
  teacherAccount?: { teacherId: string; teacher: { employeeCode: string } } | null;
  lastLoginAt: Date | null; createdAt: Date;
  mustChangePassword: boolean;
  theme: string;
  role: { id: string; key: string; name: string; permissions: { permissionKey: string }[] };
};

export function toSafeUser(u: UserRow): SafeUser {
  return {
    id: u.id, username: u.username, name: u.name, isActive: u.isActive,
    kind: u.kind,
    teacherId: u.teacherAccount?.teacherId ?? null,
    teacherCode: u.teacherAccount?.teacher.employeeCode ?? null,
    lastLoginAt: u.lastLoginAt, createdAt: u.createdAt,
    mustChangePassword: u.mustChangePassword, theme: u.theme,
    role: { id: u.role.id, key: u.role.key, name: u.role.name },
  };
}

/**
 * The user as a card sign-in sees them. "Choose your own password first" guards
 * a password somebody else saw. A student signing in with their card never used
 * that password and was never given one (they could not change it), so for a
 * student's card session it does not apply; a password sign-in to the same
 * account is still held until it is changed. Staff card sessions keep the rule.
 */
export function cardSessionUser(u: UserRow): SafeUser {
  const user = toSafeUser(u);
  return u.kind === "STUDENT" ? { ...user, mustChangePassword: false } : user;
}

export function permissionSet(u: UserRow): Set<string> {
  return new Set(u.role.permissions.map((p) => p.permissionKey));
}


/**
 * Resolve a bearer token to an auth context, or throw Unauthorized. Rejects a
 * missing, revoked or expired session, and a session whose user was
 * deactivated after signing in (so disabling an account cuts its live sessions
 * on their next request).
 */
export async function resolveSession(token: string): Promise<AuthContext> {
  const tokenHash = hashToken(token);
  const session = await prisma.session.findUnique({
    where: { tokenHash },
    include: { user: { include: userWithAccess } },
  });
  if (!session || session.revokedAt || session.expiresAt <= new Date()) {
    throw new UnauthorizedError("Session is invalid or has expired");
  }
  if (!session.user.isActive) {
    throw new UnauthorizedError("This account is deactivated");
  }
  // Best-effort activity stamp; never block the request on it.
  prisma.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date() } }).catch(() => {});
  const u = session.user as UserRow;
  return {
    user: session.method === "card" ? cardSessionUser(u) : toSafeUser(u),
    permissions: permissionSet(u),
    session: { id: session.id, actorUserId: session.actorUserId, method: session.method },
  };
}

/** `markKey` signs this phone's waiting marks: only in the person's own sign-in reply, only when the phone sent its device id. */
export type LoginResult = { token: string; user: SafeUser; permissions: string[]; markKey?: string };

/** Where a sign-in comes from: the hash of the device's id (when it sent a good one), and whether the app asked for the date of birth anyway. */
export type SignInFrom = { deviceHash?: string | null; birthCheck?: boolean };

/**
 * Open the session for a password sign-in that has passed every check. Students
 * get a 7-day session, everyone else 30 days. The device is remembered.
 */
export async function finishPasswordLogin(userId: string, from: { deviceHash: string | null; mustChange: boolean }): Promise<LoginResult> {
  const user = await prisma.user.findUnique({ where: { id: userId }, include: userWithAccess });
  if (!user || !user.isActive) throw new UnauthorizedError("Invalid username or password");
  const token = generateToken();
  const session = await prisma.session.create({
    data: { tokenHash: hashToken(token), userId: user.id, deviceHash: from.deviceHash, expiresAt: sessionExpiryFor(user.kind) },
  });
  await prisma.user.update({
    where: { id: user.id },
    data: { lastLoginAt: new Date(), ...(from.mustChange && { mustChangePassword: true }) },
  });
  const markKey = await rememberDevice(user.id, from.deviceHash);
  await recordAudit({ action: "login", actorUserId: user.id, targetType: "session", targetId: session.id });

  const u = { ...user, mustChangePassword: user.mustChangePassword || from.mustChange } as UserRow;
  return { token, user: toSafeUser(u), permissions: [...permissionSet(u)], ...(markKey && { markKey }) };
}

/** Verify credentials and open a session, or, for a student on a new device, hold it for the date of birth.
 * Failure is deliberately vague — the same message whether the username is unknown, the password is wrong, or the
 * account is deactivated — so it leaks nothing about which accounts exist. */
export async function login(typed: string, password: string, from: SignInFrom = {}): Promise<LoginResult | BirthAsk> {
  // Every username is made in lower case (a student's is the roll number), so "25BCA155" as printed is the same account.
  const username = typed.trim().toLowerCase();
  const user = await prisma.user.findUnique({ where: { username }, include: userWithAccess });
  const bad = () => new UnauthorizedError("Invalid username or password");

  if (!user || !user.isActive) {
    await recordAudit({ action: "login_failed", targetType: "user", targetId: user?.id ?? null, detail: { username } });
    throw bad();
  }
  if (!(await verifyPassword(password, user.passwordHash))) {
    await recordAudit({ action: "login_failed", actorUserId: user.id, targetType: "user", targetId: user.id, detail: { username } });
    throw bad();
  }

  // The seeding pattern is public knowledge: whoever signs in with it must change it first.
  const onPattern = password === defaultPasswordFor(user.username);
  const deviceHash = from.deviceHash ?? null;
  if (user.kind === "STUDENT") {
    const ask = await birthAskFor(user.id, deviceHash, from.birthCheck === true);
    if (ask) {
      const challenge = issueChallenge({ userId: user.id, username: user.username, method: "password", deviceHash, mustChange: onPattern, studentId: ask.id });
      return { needsBirthDate: true, challenge, name: ask.name };
    }
  }
  return finishPasswordLogin(user.id, { deviceHash, mustChange: onPattern });
}

/** Revoke the session behind a token. Idempotent: an unknown or already-dead
 * token is a no-op, not an error, so a client can always "log out". */
export async function logout(token: string, actorUserId?: string): Promise<void> {
  const tokenHash = hashToken(token);
  const session = await prisma.session.findUnique({ where: { tokenHash } });
  if (!session || session.revokedAt) return;
  await prisma.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
  await recordAudit({ action: "logout", actorUserId: actorUserId ?? session.userId, targetType: "session", targetId: session.id });
}

/**
 * Start impersonation: open a session that authenticates AS `targetUserId`, but
 * stamped with the real actor. The route already gated this behind the
 * `impersonate` permission. A dev cannot impersonate a deactivated account, and
 * impersonating yourself is pointless and refused.
 */
export async function impersonate(actorUserId: string, targetUserId: string, opts: { lastsMinutes?: number } = {}): Promise<LoginResult> {
  if (actorUserId === targetUserId) throw new ForbiddenError("You are already yourself");
  const target = await prisma.user.findUnique({ where: { id: targetUserId }, include: userWithAccess });
  if (!target) throw new NotFoundError("User", targetUserId);
  if (!target.isActive) throw new ForbiddenError("Cannot impersonate a deactivated account");
  // Viewing as someone is a step down, never up: nobody becomes an account that can do more than they can.
  await assertCanActOn(target.id, actorUserId);

  // Viewing as a student is short, however it was started.
  const lasts = opts.lastsMinutes ?? ((target as UserRow).role.key === "student" ? 30 : undefined);
  const token = generateToken();
  const session = await prisma.session.create({
    data: { tokenHash: hashToken(token), userId: target.id, actorUserId, expiresAt: lasts ? sessionExpiry(new Date(), lasts * 60_000) : sessionExpiry() },
  });
  await recordAudit({ action: "impersonate_start", actorUserId, targetType: "user", targetId: target.id });

  const u = target as UserRow;
  return { token, user: toSafeUser(u), permissions: [...permissionSet(u)] };
}

/** End an impersonation session. Only an impersonation session can be stopped
 * this way; a normal session is refused (there is nothing to step out of). The
 * client resumes with the original token it kept. */
export async function stopImpersonation(ctx: AuthContext): Promise<void> {
  if (!ctx.session.actorUserId) throw new ForbiddenError("Not currently impersonating");
  await prisma.session.update({ where: { id: ctx.session.id }, data: { revokedAt: new Date() } });
  await recordAudit({ action: "impersonate_stop", actorUserId: ctx.session.actorUserId, targetType: "user", targetId: ctx.user.id });
}

/** Shortest password anyone may choose for themself. */
export const MIN_PASSWORD = 8;
/** bcrypt reads only the first 72 bytes; anything after would be silently ignored, so it is refused. */
export const MAX_PASSWORD_BYTES = 72;

/** The length rules for a password a person chooses. Returns the refusal, or null when it is fine. */
export function passwordLengthProblem(next: string): string | null {
  if (next.trim().length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters`;
  if (Buffer.byteLength(next, "utf8") > MAX_PASSWORD_BYTES) return `Use at most ${MAX_PASSWORD_BYTES} characters (fewer if you use letters outside English)`;
  return null;
}

/**
 * Change your own password. The current one must be right; every other
 * session of yours is signed out, this one stays. Not while viewing as
 * someone else — a dev must not set another person's password this way.
 */
export const THEMES = ["light", "dark", "auto"] as const;

/**
 * Light, dark or follow the device, kept on your own account. Not while viewing
 * as someone else: their look is theirs to choose.
 */
export async function setOwnTheme(ctx: AuthContext, theme: string): Promise<{ theme: string }> {
  if (ctx.session.actorUserId) throw new ForbiddenError("Stop viewing as someone else before changing how the app looks");
  if (!(THEMES as readonly string[]).includes(theme)) throw new ValidationError("Choose light, dark or auto");
  await prisma.user.update({ where: { id: ctx.user.id }, data: { theme } });
  return { theme };
}

export async function changeOwnPassword(ctx: AuthContext, current: string, next: string): Promise<void> {
  if (ctx.session.actorUserId) throw new ForbiddenError("Stop viewing as someone else before changing a password");
  const lengthProblem = passwordLengthProblem(next);
  if (lengthProblem) throw new ValidationError(lengthProblem);
  if (next === current) throw new ValidationError("Choose a password different from the current one");
  const user = await prisma.user.findUnique({ where: { id: ctx.user.id } });
  if (!user || !(await verifyPassword(current, user.passwordHash))) throw new ValidationError("The current password is not right");
  if (next === defaultPasswordFor(user.username)) throw new ValidationError("That password is too easy to guess. Choose another.");
  const passwordHash = await hashPassword(next);
  // A face is registered under one password; a new one starts face sign-in afresh.
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: user.id }, data: { passwordHash, mustChangePassword: false } });
    await revokeFaceLogin(user.id, "password changed", tx);
  });
  await prisma.session.updateMany({
    where: { userId: user.id, revokedAt: null, NOT: { id: ctx.session.id } },
    data: { revokedAt: new Date() },
  });
  await recordAudit({ action: "password_change", actorUserId: user.id, targetType: "user", targetId: user.id });
}
