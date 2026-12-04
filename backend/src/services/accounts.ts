import type { AccountKind, Prisma } from "@prisma/client";
import { prisma } from "../db/client.js";
import { ForbiddenError, ValidationError } from "./errors.js";

/**
 * Sign-in accounts of every kind. One table (User) carries what every account
 * has: username, password, role, on/off, sessions. Who an account belongs to
 * sits in exactly one link table, matching its `kind`:
 *
 *   STAFF   → StaffAccount → Staff    (office, registrar, developers)
 *   TEACHER → TeacherAccount → Teacher
 *   STUDENT → StudentAccount → Student
 *
 * The database refuses a link whose kind differs from its account's. Every new
 * account is made here, so the account and its link are always written together.
 */

/** Who a new account is for. A staff member without a row yet gets one made from the account's name. */
export type AccountOwner =
  | { kind: "STAFF"; staffId?: string; designation?: string | null }
  | { kind: "TEACHER"; teacherId: string }
  | { kind: "STUDENT"; studentId: string };

export type NewAccount = {
  username: string;
  name: string;
  passwordHash: string;
  roleId: string;
  isActive?: boolean;
  /** A first password is one somebody else chose or saw, so by default it must be changed at first sign-in. */
  mustChangePassword?: boolean;
  owner: AccountOwner;
};

const KIND_WORD: Record<AccountKind, string> = { STAFF: "staff", TEACHER: "teacher", STUDENT: "student" };

/** A role kept for one kind of account can't be given to another: a teacher role on a staff account opens teacher pages with no teacher behind them. */
export async function assertRoleFits(roleId: string, kind: AccountKind, db: Prisma.TransactionClient = prisma) {
  const role = await db.role.findUnique({ where: { id: roleId }, select: { name: true, forKind: true } });
  if (!role) throw new ValidationError(`No such role`);
  if (role.forKind === "STUDENT" && kind !== "STUDENT") {
    throw new ForbiddenError("The student role is only given through a student's record");
  }
  if (role.forKind && role.forKind !== kind) {
    throw new ValidationError(`The ${role.name} role is for ${KIND_WORD[role.forKind]} accounts; this is a ${KIND_WORD[kind]} account`);
  }
}

/** Make an account and its owner link in one go. Pass a transaction to fold it into a bigger write. */
export async function createAccount<S extends Prisma.UserSelect>(input: NewAccount, select: S, db: Prisma.TransactionClient = prisma) {
  const { owner } = input;
  await assertRoleFits(input.roleId, owner.kind, db);
  const link =
    owner.kind === "TEACHER" ? { teacherAccount: { create: { teacherId: owner.teacherId } } }
    : owner.kind === "STUDENT" ? { studentAccount: { create: { studentId: owner.studentId } } }
    : {
        staffAccount: {
          create: owner.staffId
            ? { staffId: owner.staffId }
            : { staff: { create: { name: input.name, designation: owner.designation ?? null } } },
        },
      };
  return db.user.create({
    data: {
      username: input.username,
      name: input.name,
      passwordHash: input.passwordHash,
      roleId: input.roleId,
      isActive: input.isActive ?? true,
      mustChangePassword: input.mustChangePassword ?? true,
      kind: owner.kind,
      ...link,
    },
    select,
  });
}

/** The teacher behind an account, or null for staff and students. */
export async function teacherOfAccount(userId: string, db: Prisma.TransactionClient = prisma): Promise<string | null> {
  const link = await db.teacherAccount.findUnique({ where: { userId }, select: { teacherId: true } });
  return link?.teacherId ?? null;
}

/** The account a teacher signs in with, if they have one. */
export async function accountOfTeacher(teacherId: string, db: Prisma.TransactionClient = prisma) {
  const link = await db.teacherAccount.findUnique({ where: { teacherId }, select: { user: { select: { id: true, isActive: true, username: true } } } });
  return link?.user ?? null;
}
