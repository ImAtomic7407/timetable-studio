import { timingSafeEqual } from "node:crypto";
import { rollFromStudentCode, studentCode, STUDENT_CODE_LENGTH } from "@core";
import { currentKeyVersion, deriveCode, hasKey } from "../auth/qrKeys.js";
import { prisma } from "../db/client.js";
import { recordAudit } from "./audit.js";
import { NotFoundError, ServiceError } from "./errors.js";

/**
 * A student's attendance QR code, signed (docs/design-class-attendance.md,
 * "The scan check").
 *
 * The first 18 characters are the roll-number code of `@core/studentCode.ts`,
 * which anyone can make for any roll number. On its own it would let a student
 * print a friend's code and mark them present. So the server adds:
 *
 *   19th character   the version of the card key it was signed with (0-9, A-Z)
 *   last 8           a signature over the roll number and the student's
 *                    `codeIssue`, made with that key (auth/qrKeys.ts)
 *
 * Only the server holds the key, so only the server can make a code, and a scan
 * is good only when the signature matches. Making a new code for a student
 * (a lost card) moves `codeIssue` on, and every older code of theirs stops.
 */

const ABC = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const SIG_LENGTH = 8;
export const STUDENT_PASS_LENGTH = STUDENT_CODE_LENGTH + 1 + SIG_LENGTH;

const sig = (version: number, rollNo: string, issue: number) => deriveCode(version, `student-pass:${rollNo}:${issue}`, ABC, SIG_LENGTH);

/** The code to print for a student, signed with today's key. */
export function makePass(rollNo: string, issue: number): string {
  const version = currentKeyVersion();
  if (version < 0 || version >= ABC.length) throw new ServiceError("The card key version is out of range for student codes", 500, "key_version");
  return studentCode(rollNo) + ABC[version] + sig(version, rollNo, issue);
}

export type PassRead =
  | { kind: "pass"; rollNo: string; version: number; signature: string }
  /** The 18-character code from before codes were signed: the roll number only. */
  | { kind: "unsigned"; rollNo: string }
  | { kind: "none" };

/** What a scanned text is. Lower case, spaces and dashes are forgiven. */
export function readPass(raw: string): PassRead {
  const text = String(raw ?? "").toUpperCase().replace(/[\s-]/g, "");
  if (text.length === STUDENT_CODE_LENGTH) {
    const roll = rollFromStudentCode(text);
    return roll ? { kind: "unsigned", rollNo: roll } : { kind: "none" };
  }
  if (text.length !== STUDENT_PASS_LENGTH) return { kind: "none" };
  const roll = rollFromStudentCode(text.slice(0, STUDENT_CODE_LENGTH));
  const version = ABC.indexOf(text[STUDENT_CODE_LENGTH]);
  if (!roll || version < 0) return { kind: "none" };
  return { kind: "pass", rollNo: roll, version, signature: text.slice(STUDENT_CODE_LENGTH + 1) };
}

/** True when the signature is the server's, for the student's current code. */
export function passIsGood(read: Extract<PassRead, { kind: "pass" }>, issue: number): boolean {
  if (!hasKey(read.version)) return false;
  const want = Buffer.from(sig(read.version, read.rollNo, issue));
  const got = Buffer.from(read.signature);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** How many replaced codes back a scan is still recognised as "old" rather than "forged". */
const OLD_CODES_KEPT = 20;

/** A signed code against the student's current issue: theirs now, an older one of theirs, or never the server's. */
export function passAge(read: Extract<PassRead, { kind: "pass" }>, issue: number): "good" | "old" | "forged" {
  if (passIsGood(read, issue)) return "good";
  for (let i = issue - 1; i >= Math.max(1, issue - OLD_CODES_KEPT); i--) if (passIsGood(read, i)) return "old";
  return "forged";
}

// ---- For the office: the codes to print, a new code, and checking one ------------------------

export type PassOut = { studentId: string; rollNo: string; code: string };

/** The current codes of up to 200 students, in the order asked. */
export async function passesOf(studentIds: string[]): Promise<PassOut[]> {
  const ids = [...new Set(studentIds)].slice(0, 200);
  const rows = await prisma.student.findMany({ where: { id: { in: ids } }, select: { id: true, rollNo: true, codeIssue: true } });
  const by = new Map(rows.map((r) => [r.id, r]));
  return ids.flatMap((id) => {
    const r = by.get(id);
    return r ? [{ studentId: r.id, rollNo: r.rollNo, code: makePass(r.rollNo, r.codeIssue) }] : [];
  });
}

/**
 * A new code for a student (a lost or shared card): every older code of theirs
 * stops working, and so does every portal session opened with one of them
 * (the code is also their sign-in card). Audited.
 */
export async function renewPass(actorUserId: string, studentId: string): Promise<PassOut> {
  const s = await prisma.student.findUnique({ where: { id: studentId }, select: { id: true, rollNo: true } });
  if (!s) throw new NotFoundError("Student", studentId);
  const r = await prisma.$transaction(async (tx) => {
    const r = await tx.student.update({ where: { id: s.id }, data: { codeIssue: { increment: 1 } }, select: { id: true, rollNo: true, codeIssue: true } });
    await tx.session.updateMany({
      where: { revokedAt: null, method: "card", user: { studentAccount: { studentId: s.id } } },
      data: { revokedAt: new Date() },
    });
    return r;
  });
  await recordAudit({ action: "student.code_renewed", actorUserId, targetType: "student", targetId: r.id, detail: { rollNo: r.rollNo, issue: r.codeIssue } });
  return { studentId: r.id, rollNo: r.rollNo, code: makePass(r.rollNo, r.codeIssue) };
}

export type PassCheck = {
  result: "good" | "old" | "unsigned" | "forged" | "unknown" | "not_a_code";
  student: { studentId: string; rollNo: string; name: string } | null;
};

/**
 * Whose code this is, for the office's "Read a code" box. "old" is a code
 * replaced by a newer one; "forged" carries a signature the server never made.
 */
export async function checkPass(raw: string): Promise<PassCheck> {
  const read = readPass(raw);
  if (read.kind === "none") return { result: "not_a_code", student: null };
  const s = await prisma.student.findUnique({ where: { rollNo: read.rollNo }, select: { id: true, rollNo: true, name: true, codeIssue: true } });
  if (!s) return { result: "unknown", student: null };
  const student = { studentId: s.id, rollNo: s.rollNo, name: s.name };
  if (read.kind === "unsigned") return { result: "unsigned", student };
  return { result: passAge(read, s.codeIssue), student };
}
