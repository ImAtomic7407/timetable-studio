import { prisma } from "../db/client.js";
import { UnauthorizedError, ForbiddenError, NotFoundError, ValidationError } from "./errors.js";
import { recordAudit } from "./audit.js";
import { hashPassword, verifyPassword } from "../auth/password.js";
import { generateToken, hashToken, sessionExpiry } from "../auth/tokens.js";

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
  teacherId: string | null;
  teacherCode: string | null;
  lastLoginAt: Date | null;
  createdAt: Date;
  role: { id: string; key: string; name: string };
};

/** What the middleware attaches to a request once a token checks out. */
export type AuthContext = {
  /** The effective user — the impersonated target when impersonating. */
  user: SafeUser;
  permissions: Set<string>;
  session: { id: string; actorUserId: string | null };
};

// The include needed to build a SafeUser + its permission set in one query.
const userWithAccess = {
  role: { include: { permissions: true } },
  teacher: true,
} as const;

type UserRow = {
  id: string; username: string; name: string; isActive: boolean;
  teacherId: string | null; teacher?: { employeeCode: string } | null;
  lastLoginAt: Date | null; createdAt: Date;
  role: { id: string; key: string; name: string; permissions: { permissionKey: string }[] };
};

export function toSafeUser(u: UserRow): SafeUser {
  return {
    id: u.id, username: u.username, name: u.name, isActive: u.isActive,
    teacherId: u.teacherId,
    teacherCode: u.teacher?.employeeCode ?? null,
    lastLoginAt: u.lastLoginAt, createdAt: u.createdAt,
    role: { id: u.role.id, key: u.role.key, name: u.role.name },
  };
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
    user: toSafeUser(u),
    permissions: permissionSet(u),
    session: { id: session.id, actorUserId: session.actorUserId },
  };
}

export type LoginResult = { token: string; user: SafeUser; permissions: string[] };

/** Verify credentials and open a session. Failure is deliberately vague — the
 * same message whether the username is unknown, the password is wrong, or the
 * account is deactivated — so it leaks nothing about which accounts exist. */
export async function login(username: string, password: string): Promise<LoginResult> {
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

  const token = generateToken();
  const session = await prisma.session.create({
    data: { tokenHash: hashToken(token), userId: user.id, expiresAt: sessionExpiry() },
  });
  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  await recordAudit({ action: "login", actorUserId: user.id, targetType: "session", targetId: session.id });

  const u = user as UserRow;
  return { token, user: toSafeUser(u), permissions: [...permissionSet(u)] };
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
export async function impersonate(actorUserId: string, targetUserId: string): Promise<LoginResult> {
  if (actorUserId === targetUserId) throw new ForbiddenError("You are already yourself");
  const target = await prisma.user.findUnique({ where: { id: targetUserId }, include: userWithAccess });
  if (!target) throw new NotFoundError("User", targetUserId);
  if (!target.isActive) throw new ForbiddenError("Cannot impersonate a deactivated account");

  const token = generateToken();
  const session = await prisma.session.create({
    data: { tokenHash: hashToken(token), userId: target.id, actorUserId, expiresAt: sessionExpiry() },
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

/**
 * Change your own password. The current one must be right; every other
 * session of yours is signed out, this one stays. Not while viewing as
 * someone else — a dev must not set another person's password this way.
 */
export async function changeOwnPassword(ctx: AuthContext, current: string, next: string): Promise<void> {
  if (ctx.session.actorUserId) throw new ForbiddenError("Stop viewing as someone else before changing a password");
  if (next.length < MIN_PASSWORD) throw new ValidationError(`Use at least ${MIN_PASSWORD} characters`);
  if (next === current) throw new ValidationError("Choose a password different from the current one");
  const user = await prisma.user.findUnique({ where: { id: ctx.user.id } });
  if (!user || !(await verifyPassword(current, user.passwordHash))) throw new ValidationError("The current password is not right");
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(next) } });
  await prisma.session.updateMany({
    where: { userId: user.id, revokedAt: null, NOT: { id: ctx.session.id } },
    data: { revokedAt: new Date() },
  });
  await recordAudit({ action: "password_change", actorUserId: user.id, targetType: "user", targetId: user.id });
}
