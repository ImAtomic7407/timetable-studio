import { randomBytes, createHash } from "node:crypto";

/**
 * Session tokens. The client is handed a long random opaque string; we store
 * only its SHA-256 hash. A leaked database therefore yields no usable tokens,
 * and there is nothing to reverse — the hash is a lookup key, not a secret to
 * protect a password (the token already has 256 bits of entropy, so a fast
 * hash is correct here, unlike for passwords).
 */

/** Days a freshly issued session stays valid. */
export const SESSION_TTL_DAYS = 30;

export function generateToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function sessionExpiry(now = new Date(), lastsMs = SESSION_TTL_DAYS * 24 * 60 * 60 * 1000): Date {
  return new Date(now.getTime() + lastsMs);
}

/** Days a student's session stays valid: shorter than staff, since a phone is easily lost. */
export const STUDENT_SESSION_DAYS = 7;

/** How long a new session lasts for this kind of account ("STUDENT" or another). */
export const sessionDaysFor = (kind: string): number => (kind === "STUDENT" ? STUDENT_SESSION_DAYS : SESSION_TTL_DAYS);

/** When a session just opened for this kind of account ends. */
export const sessionExpiryFor = (kind: string, now = new Date()): Date => sessionExpiry(now, sessionDaysFor(kind) * 24 * 60 * 60 * 1000);
