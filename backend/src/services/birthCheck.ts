import { createHash, randomBytes } from "node:crypto";
import { currentKeyVersion, deriveMarkKey } from "../auth/qrKeys.js";
import { prisma } from "../db/client.js";
import { dayFromColumn } from "./studentDetails.js";

/**
 * A student's date of birth, the second thing asked on a new phone.
 * Always "YYYY-MM-DD", read from the @db.Date column in a fixed zone (UTC) so
 * the day never shifts. The value is never logged, audited or kept in history.
 */
export async function birthDateOf(studentId: string): Promise<string | null> {
  const s = await prisma.student.findUnique({ where: { id: studentId }, select: { dateOfBirth: true } });
  return dayFromColumn(s?.dateOfBirth);
}

/** The request header a phone or browser sends with its random, kept-for-good device id. */
export const DEVICE_HEADER = "x-device-id";
const DEVICE_ID = /^[A-Za-z0-9_-]{22,64}$/;

/** The SHA-256 of a well-formed device id, or null (no id, or a badly made one counts as no device). */
export function deviceHashOf(raw: unknown): string | null {
  if (typeof raw !== "string" || !DEVICE_ID.test(raw)) return null;
  return createHash("sha256").update(raw).digest("hex");
}

/** The student behind a student account (user id to student), or null for any other kind of account. */
export async function studentOfUser(userId: string): Promise<{ id: string; name: string } | null> {
  const a = await prisma.studentAccount.findUnique({ where: { userId }, select: { student: { select: { id: true, name: true } } } });
  return a?.student ?? null;
}

export async function isKnownDevice(userId: string, deviceHash: string | null): Promise<boolean> {
  if (!deviceHash) return false;
  return (await prisma.knownDevice.findUnique({ where: { userId_deviceHash: { userId, deviceHash } }, select: { userId: true } })) !== null;
}

/**
 * Remember this device for the person (or just note it was used again), and give back
 * the mark key the phone signs its waiting marks with: one per person per device, the
 * same every sign-in on it, worked out from the card key ring (nothing secret is stored).
 * It goes only into that person's own sign-in reply, never to anyone else and never to a
 * log. A device that was stopped (`revokedAt`) gets a new key when the person signs in
 * on it again. No device id, nothing to remember and no key.
 */
export async function rememberDevice(userId: string, deviceHash: string | null): Promise<string | null> {
  if (!deviceHash) return null;
  const now = new Date();
  const where = { userId_deviceHash: { userId, deviceHash } };
  const version = currentKeyVersion();
  const row = await prisma.knownDevice.upsert({
    where,
    create: { userId, deviceHash, lastSeen: now, markKeyVersion: version },
    update: { lastSeen: now },
    select: { markKeyVersion: true, markRev: true, revokedAt: true },
  });
  let { markKeyVersion, markRev } = row;
  if (row.revokedAt) {
    // Stopped earlier: a fresh key, so what the old one signed no longer counts.
    markRev += 1;
    markKeyVersion = version;
    await prisma.knownDevice.update({ where, data: { revokedAt: null, markRev, markKeyVersion } });
  } else if (markKeyVersion === null) {
    // A device seen before marks keys existed.
    markKeyVersion = version;
    await prisma.knownDevice.updateMany({ where: { userId, deviceHash, markKeyVersion: null }, data: { markKeyVersion } });
  }
  return deriveMarkKey(markKeyVersion, userId, deviceHash, markRev);
}

/** Stop a phone (or every phone of a person) from sending waiting marks until they sign in on it again. */
export async function revokeDevices(userId: string, deviceHash?: string): Promise<number> {
  const r = await prisma.knownDevice.updateMany({ where: { userId, ...(deviceHash && { deviceHash }), revokedAt: null }, data: { revokedAt: new Date() } });
  return r.count;
}

export type BirthAsk = { needsBirthDate: true; challenge: string; name: string };

/**
 * Must this sign-in be held for the date of birth? Only for a student account
 * with a date on file, on a device not seen before, or when the app asks to check.
 * Returns the student's name when it must, otherwise null.
 */
export async function birthAskFor(userId: string, deviceHash: string | null, force: boolean): Promise<{ id: string; name: string } | null> {
  const student = await studentOfUser(userId);
  if (!student) return null;
  if (!(await birthDateOf(student.id))) return null;
  if (!force && (await isKnownDevice(userId, deviceHash))) return null;
  return student;
}

// ---- Challenges: a password or card that checked out, waiting for the date. In memory only. ----

export const CHALLENGE_MS = 5 * 60 * 1000;
const MAX_CHALLENGES = 5_000;

/** What a challenge remembers: who passed which check, from which device. Never the date. */
export type Pending = {
  userId: string;
  username: string;
  method: "password" | "card";
  deviceHash: string | null;
  /** Password: the password was the public default, so it must be changed first. Card: the card's issue number, checked again at the end. */
  mustChange?: boolean;
  codeIssue?: number;
  studentId: string;
};
const pending = new Map<string, Pending & { expires: number }>();

/** For tests: forget every waiting challenge. */
export function resetChallenges(): void {
  pending.clear();
}

function purge(now: number): void {
  for (const [k, v] of pending) if (v.expires <= now) pending.delete(k);
}

/** A 32-byte random challenge, good for 5 minutes and one use. */
export function issueChallenge(p: Pending, now = Date.now()): string {
  if (pending.size >= MAX_CHALLENGES) purge(now);
  if (pending.size >= MAX_CHALLENGES) {
    // Still full of live ones: drop the oldest (Map keeps insertion order) rather than refuse a real student.
    const oldest = pending.keys().next().value;
    if (oldest !== undefined) pending.delete(oldest);
  }
  const challenge = randomBytes(32).toString("base64url");
  pending.set(challenge, { ...p, expires: now + CHALLENGE_MS });
  return challenge;
}

/** Look at a challenge without using it (to find whose wrong tries to count). */
export function peekChallenge(challenge: unknown, now = Date.now()): Pending | null {
  if (typeof challenge !== "string") return null;
  const p = pending.get(challenge);
  if (!p) return null;
  if (p.expires <= now) { pending.delete(challenge); return null; }
  return p;
}

/** Use a challenge: it is gone whatever happens next, so one challenge gives one try. */
export function takeChallenge(challenge: string, now = Date.now()): Pending | null {
  const p = peekChallenge(challenge, now);
  if (!p) return null;
  pending.delete(challenge);
  return p;
}
