import { prisma } from "../db/client.js";
import type { Prisma } from "@prisma/client";
import { NotFoundError, ForbiddenError, mapPrismaError } from "./errors.js";
import { recordAudit } from "./audit.js";
import { withLockoutGuard } from "./access.js";
import { hashPassword, defaultPasswordFor } from "../auth/password.js";

/**
 * User management (behind the `users.manage` permission at the route). A user
 * is a login in exactly one role. Passwords are never returned or accepted back
 * out — creation defaults to `<username>123` and a reset returns it there; a
 * reset is the only recovery path, and it also kills the target's live sessions
 * so a forgotten/compromised password can't keep an old session alive.
 */

// Everything about a user EXCEPT the password hash. Shared select so the hash
// can never leak by forgetting to omit it.
const publicUser = {
  id: true, username: true, name: true, isActive: true, teacherId: true,
  lastLoginAt: true, createdAt: true, updatedAt: true,
  role: { select: { id: true, key: true, name: true } },
  teacher: { select: { employeeCode: true } },
} as const;

type PublicRow = Prisma.UserGetPayload<{ select: typeof publicUser }>;

// Same shape sign-in returns: the teacher's employee code flat, so the app can find
// the teacher in a timetable (needed by "View as").
function shape({ teacher, ...rest }: PublicRow) {
  return { ...rest, teacherCode: teacher?.employeeCode ?? null };
}

export async function listUsers() {
  const rows = await prisma.user.findMany({ select: publicUser, orderBy: { username: "asc" } });
  return rows.map(shape);
}

export async function getUser(id: string) {
  const row = await prisma.user.findUnique({ where: { id }, select: publicUser });
  if (!row) throw new NotFoundError("User", id);
  return shape(row);
}

export type UserCreate = {
  username: string;
  name: string;
  roleId: string;
  teacherId?: string | null;
  password?: string; // defaults to defaultPasswordFor(username)
};

export async function createUser(input: UserCreate, actorUserId?: string) {
  const password = input.password?.trim() || defaultPasswordFor(input.username);
  try {
    const user = await prisma.user.create({
      data: {
        username: input.username,
        name: input.name,
        roleId: input.roleId,
        teacherId: input.teacherId ?? null,
        passwordHash: await hashPassword(password),
      },
      select: publicUser,
    });
    await recordAudit({ action: "user_create", actorUserId, targetType: "user", targetId: user.id, detail: { username: user.username, roleId: input.roleId } });
    return shape(user);
  } catch (e) {
    mapPrismaError(e);
  }
}

export type UserUpdate = {
  name?: string;
  roleId?: string;
  isActive?: boolean;
  teacherId?: string | null;
};

export async function updateUser(id: string, patch: UserUpdate, actorUserId?: string) {
  await getUser(id);
  // A role change or a deactivation can remove the last admin — guard both.
  const risky = patch.roleId !== undefined || patch.isActive === false;
  const run = (tx: Prisma.TransactionClient) => tx.user.update({ where: { id }, data: patch, select: publicUser });
  try {
    const user = risky ? await withLockoutGuard(run) : await run(prisma);
    // Deactivating a user cuts their live sessions.
    if (patch.isActive === false) {
      await prisma.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    }
    await recordAudit({ action: "user_update", actorUserId, targetType: "user", targetId: id, detail: patch });
    return shape(user);
  } catch (e) {
    if (e instanceof ForbiddenError) throw e;
    mapPrismaError(e);
  }
}

/** Deactivate rather than delete — history (audit, timetables) may reference the
 * account. Reversible by updateUser({ isActive: true }). */
export async function deactivateUser(id: string, actorUserId?: string) {
  await getUser(id);
  const user = await withLockoutGuard((tx) => tx.user.update({ where: { id }, data: { isActive: false }, select: publicUser }));
  await prisma.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
  await recordAudit({ action: "user_deactivate", actorUserId, targetType: "user", targetId: id });
  return shape(user);
}

/** Reset a user's password back to `<username>123` and kill their sessions.
 * Returns the new password so the admin can hand it over once. */
export async function resetPassword(id: string, actorUserId?: string) {
  const user = await getUser(id);
  const password = defaultPasswordFor(user.username);
  await prisma.user.update({ where: { id }, data: { passwordHash: await hashPassword(password) } });
  await prisma.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
  await recordAudit({ action: "password_reset", actorUserId, targetType: "user", targetId: id });
  return { username: user.username, password };
}
