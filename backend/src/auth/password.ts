import bcrypt from "bcryptjs";

/**
 * Password hashing. bcrypt (salted, deliberately slow) — a real upgrade over
 * the app's client-side unsalted SHA-256, which is why the backend owns its
 * own hashing. Cost 10 is the standard interactive-login trade-off.
 *
 * The single rule for default passwords lives here: every seeded or reset
 * account is `<username>123`, and a reset is the only recovery path. Change it
 * in one place or not at all.
 */

const COST = 10;

export function defaultPasswordFor(username: string): string {
  return `${username}123`;
}

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, COST);
}

export function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}
