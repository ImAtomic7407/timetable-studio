import { prisma } from "../db/client.js";
import type { Prisma } from "@prisma/client";
import { NotFoundError, ForbiddenError, ValidationError, mapPrismaError } from "./errors.js";
import { recordAudit } from "./audit.js";
import { assertCanActOn, assertRoleBelow, withLockoutGuard } from "./access.js";
import { revokeForTeacher } from "./face.js";
import { revokeFaceLogin } from "./faceLoginCore.js";
import { createAccount, assertRoleFits } from "./accounts.js";
import { record, snapshot } from "./history.js";
import { hashPassword, oneTimePassword } from "../auth/password.js";
import { passwordLengthProblem } from "./auth.js";
import { cached } from "../cache/index.js";

/**
 * User management (behind the `users.manage` permission at the route): staff
 * and teacher accounts. Student accounts are made and run from the student
 * (services/studentAccounts.ts). A new account and a reset get a one-time
 * password, returned once so the admin can hand it over; the owner must choose
 * their own at the next sign-in. A reset also kills the target's live sessions
 * so a forgotten/compromised password can't keep an old session alive.
 *
 * Nobody acts on an account whose role is not strictly below theirs (`assertCanActOn`),
 * so `users.manage` never reaches the developer's account or anyone above.
 */

// Everything about a user EXCEPT the password hash. Shared select so the hash
// can never leak by forgetting to omit it.
const publicUser = {
  id: true, username: true, name: true, isActive: true, kind: true,
  lastLoginAt: true, createdAt: true, updatedAt: true, mustChangePassword: true,
  role: { select: { id: true, key: true, name: true } },
  teacherAccount: { select: { teacherId: true, teacher: { select: { employeeCode: true } } } },
  staffAccount: { select: { staffId: true } },
} as const;

type PublicRow = Prisma.UserGetPayload<{ select: typeof publicUser }>;

// Same shape sign-in returns: the teacher's id and employee code flat, so the
// app can find the teacher in a timetable (needed by "View as").
function shape({ teacherAccount, staffAccount, ...rest }: PublicRow) {
  return {
    ...rest,
    teacherId: teacherAccount?.teacherId ?? null,
    teacherCode: teacherAccount?.teacher.employeeCode ?? null,
    staffId: staffAccount?.staffId ?? null,
  };
}

/** Staff and teachers. Students have their own list (they number in the thousands) and their own account actions. */
export async function listUsers() {
  return cached("users:list", readUsers);
}

async function readUsers() {
  const rows = await prisma.user.findMany({ where: { kind: { not: "STUDENT" } }, select: publicUser, orderBy: { username: "asc" } });
  return rows.map(shape);
}

const STUDENT_NOTE = "This is a student's sign-in. Manage it from the Students tab";

/** Staff-account actions never touch a student's sign-in: that goes through the student, with its own permission. */
export async function assertStaff(id: string) {
  const u = await prisma.user.findUnique({ where: { id }, select: { kind: true } });
  if (u?.kind === "STUDENT") throw new ForbiddenError(STUDENT_NOTE);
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
  /** A teacher's account when set; otherwise a staff account, with a new Staff row made for the person. */
  teacherId?: string | null;
  /** What the staff member does ("Office assistant"); staff accounts only. */
  designation?: string | null;
  /** The first password; a one-time one when left out. Either way it must be changed at the first sign-in. */
  password?: string;
};

/**
 * Nobody hands out as much as they hold: the role given must be strictly below
 * the actor's own (`services/access.ts`). Scripts and seeding (no actor) skip it.
 */
export const assertCanGrant = (roleId: string, actorUserId?: string) => assertRoleBelow(roleId, actorUserId, "give that role");

export async function createUser(input: UserCreate, actorUserId?: string) {
  await assertCanGrant(input.roleId, actorUserId);
  const lengthProblem = input.password === undefined ? null : passwordLengthProblem(input.password);
  if (lengthProblem) throw new ValidationError(`${lengthProblem}, or leave the password out for a one-time one`);
  const chosen = input.password !== undefined;
  const password = chosen ? input.password! : oneTimePassword();
  try {
    const passwordHash = await hashPassword(password);
    const user = await prisma.$transaction(async (tx) => {
      const made = await createAccount(
        {
          username: input.username,
          name: input.name,
          roleId: input.roleId,
          passwordHash,
          owner: input.teacherId ? { kind: "TEACHER", teacherId: input.teacherId } : { kind: "STAFF", designation: input.designation },
        },
        publicUser,
        tx,
      );
      await record(tx, {
        actorId: actorUserId, area: "accounts", action: "user.create", targetId: made.id, count: 1,
        summary: `Made the account ${made.username} (${made.name}) as ${made.role.name}`,
      }, new Map(), { users: [made.id] });
      return made;
    });
    await recordAudit({ action: "user_create", actorUserId, targetType: "user", targetId: user.id, detail: { username: user.username, roleId: input.roleId, kind: user.kind } });
    // Shown once, to hand over; never stored or logged in plain form.
    return { ...shape(user), ...(!chosen && { firstPassword: password }) };
  } catch (e) {
    if (e instanceof ValidationError) throw e;
    mapPrismaError(e);
  }
}

/** One line for the change history: names only. */
function saidOf(before: ReturnType<typeof shape>, after: PublicRow): string {
  const parts: string[] = [];
  if (after.name !== before.name) parts.push(`renamed ${before.name} to ${after.name}`);
  if (after.role.id !== before.role.id) parts.push(`role ${before.role.name} to ${after.role.name}`);
  if (after.isActive !== before.isActive) parts.push(after.isActive ? "switched on" : "switched off");
  if ((after.teacherAccount?.teacherId ?? null) !== before.teacherId) parts.push("linked to another teacher");
  return `${after.username}: ${parts.join(", ") || "no change"}`;
}

export type UserUpdate = {
  name?: string;
  roleId?: string;
  isActive?: boolean;
  /** Move a teacher's account to another teacher (fixing a wrong pick). An account never changes kind. */
  teacherId?: string | null;
};

export async function updateUser(id: string, patch: UserUpdate, actorUserId?: string) {
  const before = await getUser(id);
  await assertStaff(id);
  await assertCanActOn(id, actorUserId);
  // Your own name is yours to fix; your own role and switch are never yours.
  if (actorUserId === id && (patch.roleId !== undefined && patch.roleId !== before.role.id || patch.isActive === false)) {
    throw new ForbiddenError("You cannot change your own role or switch off your own account");
  }
  const { teacherId, ...fields } = patch;
  if (teacherId !== undefined && teacherId !== before.teacherId) {
    if (before.kind !== "TEACHER" || !teacherId) {
      throw new ValidationError("An account stays the kind it was made as. Make a new account for this person instead");
    }
  }
  if (fields.roleId !== undefined) await assertRoleFits(fields.roleId, before.kind);
  if (fields.roleId !== undefined && fields.roleId !== before.role.id) await assertCanGrant(fields.roleId, actorUserId);
  // A role change or a deactivation can remove the last admin — guard both.
  const risky = fields.roleId !== undefined || fields.isActive === false;
  const run = async (tx: Prisma.TransactionClient) => {
    const snap = await snapshot(tx, { users: [id] });
    if (teacherId && teacherId !== before.teacherId) {
      await tx.teacherAccount.update({ where: { userId: id }, data: { teacherId } });
    }
    const user = await tx.user.update({ where: { id }, data: fields, select: publicUser });
    // Switching a teacher's account off also takes their face off the kiosks.
    const linked = user.teacherAccount?.teacherId;
    if (fields.isActive === false && linked) await revokeForTeacher(linked, "account off", tx);
    if (fields.isActive === false) await revokeFaceLogin(id, "account off", tx);
    await record(tx, { actorId: actorUserId, area: "accounts", action: "user.update", targetId: id, count: 1, summary: saidOf(before, user) }, snap, { users: [id] });
    return user;
  };
  try {
    const user = risky ? await withLockoutGuard(run) : await prisma.$transaction(run);
    // Deactivating a user cuts their live sessions.
    if (fields.isActive === false) {
      await prisma.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    }
    await recordAudit({ action: "user_update", actorUserId, targetType: "user", targetId: id, detail: patch });
    return shape(user);
  } catch (e) {
    if (e instanceof ForbiddenError || e instanceof ValidationError) throw e;
    mapPrismaError(e);
  }
}

/** Deactivate rather than delete — history (audit, timetables) may reference the
 * account. Reversible by updateUser({ isActive: true }). */
export async function deactivateUser(id: string, actorUserId?: string) {
  await getUser(id);
  await assertStaff(id);
  await assertCanActOn(id, actorUserId);
  if (actorUserId === id) throw new ForbiddenError("You cannot switch off your own account");
  const user = await withLockoutGuard(async (tx) => {
    const snap = await snapshot(tx, { users: [id] });
    const user = await tx.user.update({ where: { id }, data: { isActive: false }, select: publicUser });
    await record(tx, { actorId: actorUserId, area: "accounts", action: "user.deactivate", targetId: id, count: 1, summary: `Switched off ${user.username} (${user.name})` }, snap, { users: [id] });
    // A teacher's registered face is taken off the kiosks with the account.
    if (user.teacherAccount) await revokeForTeacher(user.teacherAccount.teacherId, "account off", tx);
    await revokeFaceLogin(id, "account off", tx);
    return user;
  });
  await prisma.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
  await recordAudit({ action: "user_deactivate", actorUserId, targetType: "user", targetId: id });
  return shape(user);
}

/** Give a user a one-time password and kill their sessions. Returns it so the
 * admin can hand it over once; the owner must choose their own at the next sign-in. */
export async function resetPassword(id: string, actorUserId?: string) {
  const user = await getUser(id);
  await assertStaff(id);
  await assertCanActOn(id, actorUserId);
  const password = oneTimePassword();
  const passwordHash = await hashPassword(password);
  // A reset hands the account to whoever holds the new password: face sign-in goes in the same step.
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id }, data: { passwordHash, mustChangePassword: true } });
    await revokeFaceLogin(id, "password reset", tx);
  });
  await prisma.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
  await recordAudit({ action: "password_reset", actorUserId, targetType: "user", targetId: id });
  return { username: user.username, password };
}
