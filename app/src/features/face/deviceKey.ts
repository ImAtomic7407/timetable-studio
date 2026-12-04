/**
 * This computer's own key for face sign-in.
 *
 * Registering a face makes a key pair in this browser. The private half is kept
 * as a non-extractable WebCrypto key in IndexedDB: the page can ask it to sign
 * but can never read it out. Every face sign-in is signed with it, so a face
 * template captured on the wire is useless anywhere else, and a stranger's
 * computer that holds no key cannot even try. The server keeps only the public
 * half. See docs/design-face-login.md.
 */
import type { FaceLoginRequest } from "../../data/domains/auth/authPort";

export type StoredDevice = {
  deviceId: string;
  /** Who registered here, for the shared-computer list; not a secret. */
  label: string;
  privateKey: CryptoKey;
  publicKey: string;
  createdAt: number;
  /** The key of a shared computer (the front office): the same one for every person scanned here. */
  shared?: boolean;
  /** For a shared computer: the account this key was used for, so removing their face clears it here too. */
  ownerId?: string;
};

/** At most this many keys are tried in one sign-in (the server's limit). */
export const MAX_ATTEMPTS = 8;

// ---- Pure encoding, the same bytes the server builds (backend/src/services/faceLogin.ts) ----

export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** A unit-length face template as the server reads it: 32-bit floats, little-endian, base64. */
export function encodeTemplate(t: Float32Array): string {
  const buf = new ArrayBuffer(t.length * 4);
  const view = new DataView(buf);
  for (let i = 0; i < t.length; i++) view.setFloat32(i * 4, t[i], true);
  return toBase64(new Uint8Array(buf));
}

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** `nonce|deviceId|sha256hex(each template string followed by "\n")` */
export async function signedMessage(nonce: string, deviceId: string, templates: string[]): Promise<Uint8Array> {
  const body = new TextEncoder().encode(templates.map((t) => `${t}\n`).join(""));
  const digest = hex(await crypto.subtle.digest("SHA-256", body));
  return new TextEncoder().encode(`${nonce}|${deviceId}|${digest}`);
}

const ECDSA = { name: "ECDSA", namedCurve: "P-256" } as const;
const SIGN = { name: "ECDSA", hash: "SHA-256" } as const;

export async function newKeyPair(): Promise<{ privateKey: CryptoKey; publicKey: string }> {
  const pair = await crypto.subtle.generateKey(ECDSA, false, ["sign", "verify"]);
  const spki = await crypto.subtle.exportKey("spki", pair.publicKey);
  return { privateKey: pair.privateKey, publicKey: toBase64(new Uint8Array(spki)) };
}

export async function sign(privateKey: CryptoKey, message: Uint8Array): Promise<string> {
  // Copy into a plain ArrayBuffer-backed view, which is what WebCrypto's types ask for.
  const sig = await crypto.subtle.sign(SIGN, privateKey, new Uint8Array(message));
  return toBase64(new Uint8Array(sig));
}

/** One signed attempt per device key held here, newest first, none over the limit. */
export async function buildRequest(
  devices: StoredDevice[],
  nonce: string,
  modelVersion: string,
  templates: Float32Array[],
): Promise<FaceLoginRequest> {
  const encoded = templates.map(encodeTemplate);
  const attempts: FaceLoginRequest["attempts"] = [];
  for (const d of [...devices].sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_ATTEMPTS)) {
    attempts.push({ deviceId: d.deviceId, signature: await sign(d.privateKey, await signedMessage(nonce, d.deviceId, encoded)) });
  }
  return { nonce, modelVersion, dtype: "f32", templates: encoded, attempts };
}

// ---- Where the keys live: IndexedDB, in this browser only ----

const DB = "cts-face";
const STORE = "devices";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "deviceId" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("This browser would not open its key store"));
  });
}

async function run<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = work(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

/** The keys this browser holds. Empty (never an error) when storage is blocked. */
export async function listDevices(): Promise<StoredDevice[]> {
  try {
    return await run("readonly", (s) => s.getAll() as IDBRequest<StoredDevice[]>);
  } catch {
    return [];
  }
}

export async function saveDevice(d: StoredDevice): Promise<void> {
  await run("readwrite", (s) => s.put(d));
}

export async function forgetDevice(deviceId: string): Promise<void> {
  try {
    await run("readwrite", (s) => s.delete(deviceId));
  } catch {
    // Nothing stored, nothing to forget.
  }
}

/** Forget what this browser holds for a person scanned here (their face was removed). */
export async function forgetDevicesOf(ownerId: string): Promise<void> {
  for (const d of await listDevices()) if (d.ownerId === ownerId) await forgetDevice(d.deviceId);
}

/**
 * The key for faces scanned on this computer for other people. One key serves everyone
 * scanned here (a sign-in then signs once per person), and it is never the key of the
 * signed-in person's own face sign-in.
 */
export async function sharedComputerKey(): Promise<{ privateKey: CryptoKey; publicKey: string }> {
  const have = (await listDevices()).find((d) => d.shared);
  return have ? { privateKey: have.privateKey, publicKey: have.publicKey } : newKeyPair();
}

/** A short name for this computer, shown in the list of places a face is registered. */
export function describeThisComputer(userAgent = navigator.userAgent): string {
  const os = /Windows/.test(userAgent) ? "Windows" : /Macintosh/.test(userAgent) ? "Mac" : /CrOS/.test(userAgent) ? "Chromebook" : /Linux/.test(userAgent) ? "Linux" : "Computer";
  const browser = /Edg\//.test(userAgent) ? "Edge" : /Firefox\//.test(userAgent) ? "Firefox" : /Chrome\//.test(userAgent) ? "Chrome" : /Safari\//.test(userAgent) ? "Safari" : "browser";
  return `${os} ${browser}`;
}
