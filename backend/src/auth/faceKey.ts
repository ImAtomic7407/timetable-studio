import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * The FACE key: seals face fingerprints (embeddings) at rest with AES-256-GCM.
 * Its own key, independent of the card key, backed up apart from the database
 * (a database copy without it holds nothing usable).
 *
 * Where it comes from, in order:
 *   1. env `FACE_KEY` — 32 bytes, base64. Tests always set this.
 *   2. the key file `~/.timetable-studio/face-key.json` (or `FACE_KEY_FILE`),
 *      made on first use with mode 0600. It holds a list of keys so a later
 *      rotation can add a new current key and still open old rows.
 *
 * A sealed blob names the key that sealed it (a short id derived from the key),
 * so rotation is possible without guessing:
 *
 *   [1 byte version = 1][1 byte id length][id][12 byte IV][16 byte tag][ciphertext]
 *
 * `context` is bound as additional data (e.g. the enrolment's subject and
 * model), so a sealed blob copied onto another row does not open.
 */

type Key = { id: string; key: Buffer };
type Ring = { current: Key; all: Map<string, Key> };

const VERSION = 1;
let ring: Ring | null = null;

const keyId = (key: Buffer) => createHash("sha256").update("face-key:").update(key).digest("hex").slice(0, 12);

function fromBase64(b64: string, where: string): Buffer {
  const key = Buffer.from(b64.trim(), "base64");
  if (key.length !== 32) throw new Error(`${where} must be 32 bytes in base64 (got ${key.length} bytes)`);
  return key;
}

function keyFilePath() {
  return process.env.FACE_KEY_FILE || path.join(os.homedir(), ".timetable-studio", "face-key.json");
}

type KeyFile = { current: string; keys: { id: string; key: string; createdAt: string }[] };

function loadOrCreateFile(): Ring {
  const file = keyFilePath();
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const key = randomBytes(32);
    const id = keyId(key);
    const body: KeyFile = { current: id, keys: [{ id, key: key.toString("base64"), createdAt: new Date().toISOString() }] };
    // "wx": never overwrite a key file another process made in the meantime.
    try {
      fs.writeFileSync(file, JSON.stringify(body, null, 2), { mode: 0o600, flag: "wx" });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
  }
  const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as KeyFile;
  const all = new Map<string, Key>();
  for (const k of parsed.keys ?? []) {
    const key = fromBase64(k.key, `face key ${k.id} in ${file}`);
    all.set(keyId(key), { id: keyId(key), key });
  }
  const current = all.get(parsed.current);
  if (!current) throw new Error(`The face key file ${file} names a current key it does not hold`);
  return { current, all };
}

function keys(): Ring {
  if (ring) return ring;
  const env = process.env.FACE_KEY;
  if (env) {
    const key = fromBase64(env, "FACE_KEY");
    const k = { id: keyId(key), key };
    ring = { current: k, all: new Map([[k.id, k]]) };
  } else {
    ring = loadOrCreateFile();
  }
  return ring;
}

/** Forget the loaded key (tests that change FACE_KEY). */
export function resetFaceKeyCache() {
  ring = null;
}

/** The id of the key new seals use. */
export function currentFaceKeyId(): string {
  return keys().current.id;
}

export function sealFace(plain: Buffer, context: string): Buffer {
  const { current } = keys();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", current.key, iv);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  const id = Buffer.from(current.id, "utf8");
  return Buffer.concat([Buffer.from([VERSION, id.length]), id, iv, cipher.getAuthTag(), body]);
}

export function unsealFace(sealed: Buffer, context: string): Buffer {
  if (sealed.length < 2 || sealed[0] !== VERSION) throw new Error("Not a sealed face template");
  const idLen = sealed[1];
  const id = sealed.subarray(2, 2 + idLen).toString("utf8");
  const k = keys().all.get(id);
  if (!k) throw new Error(`Face template sealed with key ${id}, which this server does not hold`);
  let at = 2 + idLen;
  const iv = sealed.subarray(at, (at += 12));
  const tag = sealed.subarray(at, (at += 16));
  const decipher = createDecipheriv("aes-256-gcm", k.key, iv);
  decipher.setAAD(Buffer.from(context, "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(sealed.subarray(at)), decipher.final()]);
}
