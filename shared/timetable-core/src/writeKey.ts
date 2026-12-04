/**
 * Keys for a write that must happen once (`Idempotency-Key`, backend `http/middleware/idempotent.ts`).
 * One try of a post has one key; each of its files and the post itself get a key made from it here, so
 * the forms, the phone's waiting posts and the server all agree on what a key may look like.
 */

/** What the server takes as a key: URL-safe letters only, 1 to 64. */
export const WRITE_KEY = /^[A-Za-z0-9_-]{1,64}$/;

/** The key for file number `i` of a post's try. */
export const fileKey = (key: string, i: number): string => `${key}_f${i}`;

/** The key for the post itself, made after its files are up. */
export const postKey = (key: string): string => `${key}_post`;
