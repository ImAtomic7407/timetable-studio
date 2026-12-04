import bcrypt from "bcryptjs";
import { randomInt } from "node:crypto";

/**
 * Password hashing. bcrypt (salted, deliberately slow) — a real upgrade over
 * the app's client-side unsalted SHA-256, which is why the backend owns its
 * own hashing. Cost 10 is the standard interactive-login trade-off.
 *
 * A new or reset account gets a one-time password nobody can guess
 * (`oneTimePassword`), shown once to whoever made it, and must choose its own
 * at the next sign-in (`User.mustChangePassword`, enforced by the server).
 *
 * `<username>123` is only for seeding a developer's own database. It is public
 * knowledge, so an account still on it is made to change it at its next sign-in.
 */

const COST = 10;

/** The seeding pattern. The running server never gives it to an account. */
export function defaultPasswordFor(username: string): string {
  return `${username}123`;
}

const PASSWORD_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/** A first password nobody can guess (`7KQ2-M9PX-4HTR`), shown once to the person who made it. */
export function oneTimePassword(): string {
  let raw = "";
  for (let i = 0; i < 12; i++) raw += PASSWORD_ALPHABET[randomInt(PASSWORD_ALPHABET.length)];
  return raw.match(/.{4}/g)!.join("-");
}

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, COST);
}

export function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}
