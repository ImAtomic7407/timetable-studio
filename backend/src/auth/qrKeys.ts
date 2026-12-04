import { createHmac, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

/**
 * The key a sign-in card is made from, so a card can be shown again later
 * without storing the card itself.
 *
 *   secret = HMAC(key, "qr:"   + credentialId)
 *   code   = HMAC(key, "code:" + credentialId)   (printed under the QR)
 *
 * The database keeps only the hashes it needs to sign someone in, plus the
 * `keyVersion` that made the card. A leaked database alone shows no card; the
 * database and this key together do. So the key lives OUTSIDE the data folder
 * and the repository, and must be backed up on its own: lose it and every card
 * made with it can still sign in but can no longer be shown (make a new one).
 *
 * Where the key comes from, first match wins:
 *   1. QR_KEY (hex or base64, 32 bytes) as version QR_KEY_VERSION (default 1)
 *   2. a key file: QR_KEY_FILE, or ~/.timetable-studio/qr-keys.json,
 *      `{ "current": 2, "keys": { "1": "<hex>", "2": "<hex>" } }`
 *      Made on first use if missing (mode 0600). Add a version and move
 *      `current` to rotate: older cards keep working and keep showing.
 */

type Ring = { current: number; keys: Map<number, Buffer> };

let ring: Ring | null = null;

function parseKey(text: string): Buffer {
  const raw = text.trim();
  const buf = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  if (buf.length !== 32) throw new Error("The card key must be 32 bytes (64 hex letters)");
  return buf;
}

function loadRing(): Ring {
  const fromEnv = process.env.QR_KEY;
  if (fromEnv) {
    const version = Number(process.env.QR_KEY_VERSION ?? 1);
    return { current: version, keys: new Map([[version, parseKey(fromEnv)]]) };
  }
  const file = process.env.QR_KEY_FILE ?? path.join(homedir(), ".timetable-studio", "qr-keys.json");
  if (!existsSync(file)) {
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const fresh = { current: 1, keys: { "1": randomBytes(32).toString("hex") } };
    writeFileSync(file, JSON.stringify(fresh, null, 2), { mode: 0o600 });
    console.warn(`[cards] Made a new card key at ${file}. Back this file up apart from the database.`);
  }
  const parsed = JSON.parse(readFileSync(file, "utf8")) as { current: number; keys: Record<string, string> };
  const keys = new Map(Object.entries(parsed.keys).map(([v, k]) => [Number(v), parseKey(k)] as const));
  if (!keys.has(parsed.current)) throw new Error(`The card key file ${file} has no key ${parsed.current}`);
  return { current: parsed.current, keys };
}

function theRing(): Ring {
  return (ring ??= loadRing());
}

/** The version new cards are made with. */
export function currentKeyVersion(): number {
  return theRing().current;
}

/** True when a card made with this key version can be shown (the key is still here). */
export function hasKey(version: number): boolean {
  return theRing().keys.has(version);
}

function mac(version: number, label: string, credentialId: string): Buffer {
  const key = theRing().keys.get(version);
  if (!key) throw new Error(`Card key ${version} is not available`);
  return createHmac("sha256", key).update(`${label}:${credentialId}`).digest();
}

/** The QR secret of a card. */
export function deriveSecret(version: number, credentialId: string): string {
  return mac(version, "qr", credentialId).toString("base64url");
}

/**
 * The key a phone signs its waiting marks with: one per person per phone. Worked out,
 * never stored: HMAC(key, "mark:" + userId + "|" + deviceHash + "|" + rev).
 */
export function deriveMarkKey(version: number, userId: string, deviceHash: string, rev: number): string {
  return mac(version, "mark", `${userId}|${deviceHash}|${rev}`).toString("base64url");
}

/** The short code of a card, as 12 letters of the card alphabet (no dashes). */
export function deriveCode(version: number, credentialId: string, alphabet: string, length: number): string {
  const bytes = mac(version, "code", credentialId);
  let raw = "";
  for (let i = 0; i < length; i++) raw += alphabet[bytes[i] % alphabet.length];
  return raw;
}

/** For tests: forget the loaded keys so the environment is read again. */
export function resetKeyringForTests(): void {
  ring = null;
}
