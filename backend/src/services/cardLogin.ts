import { STUDENT_ROLE_KEY } from "../auth/permissions.js";
import { generateToken, hashToken, sessionExpiryFor } from "../auth/tokens.js";
import { parseDate } from "@core";
import { birthAskFor, birthDateOf, issueChallenge, rememberDevice, takeChallenge, type BirthAsk } from "./birthCheck.js";
import { prisma } from "../db/client.js";
import { recordAudit } from "./audit.js";
import { cardSessionUser, finishPasswordLogin, permissionSet, userWithAccess, type LoginResult, type SignInFrom } from "./auth.js";
import { CardRefusedError, UnauthorizedError } from "./errors.js";
import { qrLogin } from "./qr.js";
import { ensureAccount } from "./studentAccounts.js";
import { passAge, readPass } from "./studentPass.js";

/**
 * Sign in with a card: one door for every kind of card.
 *
 * One person, one QR code. Staff and teachers carry the card of qr.ts (also
 * scanned at the attendance desk). A student's card is their signed student
 * code (studentPass.ts), the same one teachers scan in class; it signs them in
 * to the student portal and nowhere else, since the account it opens holds the
 * student role only. A new code for the student stops the old one here too.
 */

const ASK_OFFICE = "Ask the office for your student QR code, or sign in with your username and password.";

async function refuse(code: "card_unknown" | "card_replaced" | "account_off", reason: string, message: string, studentId?: string): Promise<never> {
  await recordAudit({ action: "qr_login_failed", targetType: studentId ? "student" : undefined, targetId: studentId, detail: { reason, via: "student_card" } });
  throw new CardRefusedError(code, message);
}

export async function cardLogin(code: string, from: SignInFrom = {}): Promise<LoginResult | BirthAsk> {
  const read = readPass(code);
  if (read.kind === "none") return qrLogin(code, from.deviceHash ?? null);
  // The 18-character code anyone can make from a roll number proves nothing: never look the student up for it.
  if (read.kind === "unsigned") {
    return refuse("card_unknown", "unsigned", `This card was printed before student cards were made safe, so it cannot sign you in. ${ASK_OFFICE}`);
  }

  const student = await prisma.student.findUnique({
    where: { rollNo: read.rollNo },
    select: { id: true, codeIssue: true, status: true, account: { select: { user: { include: userWithAccess } } } },
  });
  // Unknown roll and a made-up signature get the same answer, so a guess learns nothing.
  const age = student ? passAge(read, student.codeIssue) : "forged";
  if (!student || age === "forged") return refuse("card_unknown", "unknown", `This card is not from this college's system. ${ASK_OFFICE}`);
  if (age === "old") return refuse("card_replaced", "replaced", `This card no longer works: a newer one was made. Use the newest card. ${ASK_OFFICE}`, student.id);
  if (student.status !== "ACTIVE") return refuse("account_off", "left", "This student is no longer studying here, so the card cannot sign in.", student.id);

  const user = student.account?.user
    ?? await prisma.user.findUnique({ where: { id: (await ensureAccount(null, student.id)).userId }, include: userWithAccess });
  if (!user || !user.isActive) return refuse("account_off", "account_off", "This sign-in is switched off. Ask the office to switch it back on.", student.id);
  // ensureAccount makes student accounts only; refuse anything else rather than open it with a student card.
  if (user.role.key !== STUDENT_ROLE_KEY || user.kind !== "STUDENT") return refuse("account_off", "not_student", "This card cannot sign in. Ask the office.", student.id);

  const deviceHash = from.deviceHash ?? null;
  const ask = await birthAskFor(user.id, deviceHash, from.birthCheck === true);
  if (ask) {
    const challenge = issueChallenge({ userId: user.id, username: user.username, method: "card", deviceHash, codeIssue: student.codeIssue, studentId: student.id });
    return { needsBirthDate: true, challenge, name: ask.name };
  }
  return openCardSession(student, user, deviceHash);
}

type CardUser = Parameters<typeof cardSessionUser>[0];

/** Open the student's card session (7 days) if their code is still the newest, and remember the device. */
async function openCardSession(student: { id: string; codeIssue: number }, user: CardUser, deviceHash: string | null): Promise<LoginResult> {
  const token = generateToken();
  const now = new Date();
  const opened = await prisma.$transaction(async (tx) => {
    // A new code made at this moment waits for this lock, then ends this session with the rest (renewPass).
    const [row] = await tx.$queryRaw<{ codeIssue: number }[]>`SELECT "codeIssue" FROM "Student" WHERE "id" = ${student.id} FOR SHARE`;
    if (row?.codeIssue !== student.codeIssue) return false;
    await tx.session.create({ data: { tokenHash: hashToken(token), userId: user.id, method: "card", deviceHash, expiresAt: sessionExpiryFor(user.kind, now) } });
    return true;
  });
  if (!opened) return refuse("card_replaced", "replaced", `This card no longer works: a newer one was made. Use the newest card. ${ASK_OFFICE}`, student.id);
  const markKey = await rememberDevice(user.id, deviceHash);
  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: now } });
  await recordAudit({ action: "qr_login", actorUserId: user.id, targetType: "user", targetId: user.id, detail: { via: "student_card", studentId: student.id } });
  return { token, user: cardSessionUser(user), permissions: [...permissionSet(user)], ...(markKey && { markKey }) };
}

const WRONG = "Invalid username or password";

/**
 * The second step for a student on a new device: the date of birth, after a
 * password or card that checked out. The challenge is used up whatever the
 * answer, and every refusal has the wrong-password words, so nothing is learned
 * about which part was wrong. The date is compared here and never logged.
 */
export async function confirmBirth(challenge: string, birthDate: string, deviceHash: string | null): Promise<LoginResult> {
  const p = takeChallenge(challenge);
  if (!p || p.deviceHash !== deviceHash) throw new UnauthorizedError(WRONG);
  const fail = async (): Promise<never> => {
    await recordAudit({ action: "login_failed", actorUserId: p.userId, targetType: "user", targetId: p.userId, detail: { username: p.username, step: "birth_date" } });
    throw new UnauthorizedError(WRONG);
  };
  const given = parseDate(String(birthDate));
  const onFile = await birthDateOf(p.studentId);
  if (!given || !onFile || given !== onFile) return fail();

  if (p.method === "password") return finishPasswordLogin(p.userId, { deviceHash, mustChange: p.mustChange === true });

  // A card: everything about the card is checked again, since time has passed.
  const student = await prisma.student.findUnique({ where: { id: p.studentId }, select: { id: true, codeIssue: true, status: true } });
  const user = await prisma.user.findUnique({ where: { id: p.userId }, include: userWithAccess });
  if (!student || !user || !user.isActive || user.kind !== "STUDENT" || student.status !== "ACTIVE" || student.codeIssue !== p.codeIssue) {
    throw new UnauthorizedError(WRONG);
  }
  return openCardSession(student, user, deviceHash);
}
