import { prisma } from "../db/client.js";
import { STUDENT_ROLE_KEY } from "../auth/permissions.js";
import { hashPassword, oneTimePassword } from "../auth/password.js";
import { recordAudit } from "./audit.js";
import { createAccount } from "./accounts.js";
import { impersonate, type LoginResult } from "./auth.js";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "./errors.js";
import type { QrStatus } from "./qr.js";
import { makePass, renewPass } from "./studentPass.js";

/**
 * A student's own sign-in. Students are admitted by the thousand and most never
 * need a login yet, so the account is made the first time somebody needs it
 * (their first sign-in with their card, a password, or viewing as them), not at
 * admission.
 *
 * A student has ONE QR code for everything: the signed code of studentPass.ts is
 * scanned in class and also signs them in (cardLogin.ts). There is no second
 * sign-in card; "a new card" here is a new code, and the old one stops both.
 *
 * Every function here touches ONE student's own account, found through the
 * student, so the permission that opens them (`students.accounts`) can never
 * reach a teacher or a developer. The account's role is `student`, which holds
 * no staff permission, and is re-checked before each action.
 */


/** How long a "view as this student" session lasts. A student's own sign-in is held to the same length it would get from a card. */
export const VIEW_AS_MINUTES = 30;

async function theStudent(studentId: string) {
  const row = await prisma.student.findUnique({ where: { id: studentId }, include: { account: { include: { user: { include: { role: true } } } } } });
  if (!row) throw new NotFoundError("Student", studentId);
  const { account, ...rest } = row;
  const s = { ...rest, user: account?.user ?? null };
  if (s.user && s.user.role.key !== STUDENT_ROLE_KEY) {
    // Cannot happen through this system; if it ever does, touch nothing.
    throw new ForbiddenError("This student's sign-in is not a student account");
  }
  return s;
}

/**
 * The student's account, made now if they have none. Never adopts an account
 * that already exists. `actorUserId` is null when the student made it themselves
 * by signing in with their card.
 */
export async function ensureAccount(actorUserId: string | null, studentId: string): Promise<{ userId: string; username: string }> {
  const s = await theStudent(studentId);
  if (s.user) return { userId: s.user.id, username: s.user.username };
  if (s.status !== "ACTIVE") throw new ValidationError("This student has left, so they cannot have a sign-in. Bring them back first");
  const role = await prisma.role.findUnique({ where: { key: STUDENT_ROLE_KEY } });
  if (!role) throw new Error("The student role is missing; run the migrations");
  const passwordHash = await hashPassword(oneTimePassword());
  const username = s.rollNo.toLowerCase();
  try {
    const made = await prisma.$transaction(async (tx) => {
      // One student, one account, even when two people ask at the same moment.
      await tx.$queryRaw`SELECT "id" FROM "Student" WHERE "id" = ${studentId} FOR UPDATE`;
      const has = await tx.studentAccount.findUnique({ where: { studentId }, select: { userId: true } });
      if (has) return { id: has.userId, username, fresh: false };
      const user = await createAccount({ username, name: s.name, passwordHash, roleId: role.id, owner: { kind: "STUDENT", studentId } }, { id: true, username: true }, tx);
      return { id: user.id, username: user.username, fresh: true };
    });
    if (made.fresh) {
      await recordAudit({ actorUserId, action: "student.account", targetType: "Student", targetId: studentId, detail: { rollNo: s.rollNo, username, ...(actorUserId ? {} : { via: "card" }) } });
    }
    return { userId: made.id, username: made.username };
  } catch (e) {
    if (typeof e === "object" && e && (e as { code?: string }).code === "P2002") {
      throw new ConflictError(`The sign-in name ${username} is already used by another account`);
    }
    throw e;
  }
}

export type StudentCardStatus = QrStatus & { hasAccount: boolean };

/** The student's card as shown and printed: the QR is their code, the typed form is the same code in three groups. */
export type StudentCard = { credentialId: string; payload: string; cardCode: string; issuedAt: Date | null };

const grouped = (code: string) => code.match(/.{1,9}/g)!.join("-");

/** When the current code was made: its last renewal, or never (the first code comes with admission). */
async function codeMadeOn(studentId: string): Promise<Date | null> {
  const last = await prisma.auditLog.findFirst({
    where: { action: "student.code_renewed", targetType: "student", targetId: studentId },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  return last?.createdAt ?? null;
}

/** Every student has a card (their code). Last used = their last sign-in with it. */
export async function cardStatus(studentId: string): Promise<StudentCardStatus> {
  const s = await theStudent(studentId);
  const lastUse = s.user
    ? await prisma.session.findFirst({ where: { userId: s.user.id, method: "card" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } })
    : null;
  return { hasAccount: Boolean(s.user), hasCredential: true, issuedAt: await codeMadeOn(s.id), lastUsedAt: lastUse?.createdAt ?? null, canShow: true };
}

/** The student's card shown again. Looking is written to the audit log. */
export async function viewCard(actorUserId: string, studentId: string): Promise<StudentCard> {
  const s = await theStudent(studentId);
  const code = makePass(s.rollNo, s.codeIssue);
  await recordAudit({ action: "qr_view", actorUserId, targetType: "student", targetId: s.id, detail: { rollNo: s.rollNo } });
  return { credentialId: s.id, payload: code, cardCode: grouped(code), issuedAt: await codeMadeOn(s.id) };
}

/** A new card: a new code. The old one stops working in class and for signing in, and its sign-ins end. */
export async function issueCard(actorUserId: string, studentId: string): Promise<StudentCard> {
  await theStudent(studentId);
  const r = await renewPass(actorUserId, studentId);
  return { credentialId: r.studentId, payload: r.code, cardCode: grouped(r.code), issuedAt: new Date() };
}

/** A new random password, shown once. Every session of the student is signed out. */
export async function resetPassword(actorUserId: string, studentId: string): Promise<{ username: string; password: string }> {
  const { userId, username } = await ensureAccount(actorUserId, studentId);
  const password = oneTimePassword();
  await prisma.user.update({ where: { id: userId }, data: { passwordHash: await hashPassword(password), mustChangePassword: true } });
  await prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  await recordAudit({ actorUserId, action: "password_reset", targetType: "user", targetId: userId });
  return { username, password };
}

/** A short session as the student, to see what they see. The audit log names the real person. */
export async function viewAs(actorUserId: string, studentId: string): Promise<LoginResult> {
  const { userId } = await ensureAccount(actorUserId, studentId);
  return impersonate(actorUserId, userId, { lastsMinutes: VIEW_AS_MINUTES });
}
