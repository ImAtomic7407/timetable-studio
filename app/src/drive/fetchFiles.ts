import { cleanFileName, FILE_KINDS, kindOf, MAX_FILE_BYTES, refusalFor } from "@core";

/**
 * Turns files picked in Google Drive into plain File objects, in the Drive tab
 * itself. The Google token goes only to Google's file address, with no
 * cookies and no referrer; the post tab (and so this server) gets the bytes,
 * never the token. Google's own Docs, Sheets and Slides come as PDF.
 */

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

/** What the picker gives for each chosen file (only the fields used). */
export type PickedDoc = { id: string; name: string; mimeType: string; sizeBytes?: number | string };

export type Fetched = { file: File } | { name: string; refusal: string };

const GOOGLE_EXPORTS: Record<string, string> = {
  "application/vnd.google-apps.document": "application/pdf",
  "application/vnd.google-apps.spreadsheet": "application/pdf",
  "application/vnd.google-apps.presentation": "application/pdf",
};

/** The kinds the picker shows: every allowed file kind plus Google's Docs, Sheets and Slides. */
export const PICKER_MIME_TYPES: readonly string[] = [
  ...new Set([...Object.values(FILE_KINDS).map((k) => k.mime.split(";")[0].trim()), ...Object.keys(GOOGLE_EXPORTS)]),
];

/** "application/pdf" for a Google Doc, Sheet or Slides; null for a file that downloads as it is. */
export const exportMimeFor = (googleMime: string): string | null => GOOGLE_EXPORTS[googleMime] ?? null;

/** The name the file gets: an export ends in .pdf (once). */
export function downloadName(name: string, googleMime: string): string {
  if (!exportMimeFor(googleMime)) return name;
  return /\.pdf$/i.test(name) ? name : `${name}.pdf`;
}

const FILE_ID = /^[A-Za-z0-9_-]{10,200}$/;
const FILES_API = "https://www.googleapis.com/drive/v3/files/";

const NOT_SENT = "Google Drive did not send this file. Try again";
const NOT_ALLOWED = "Google Drive won't let this file be downloaded";
const tooBig = () => refusalFor("x.pdf", MAX_FILE_BYTES + 1) as string;

/** The body, or null as soon as it passes the limit (the rest is never read). */
async function readCapped(res: Response, limit: number): Promise<Uint8Array | null> {
  const told = Number(res.headers.get("content-length"));
  if (Number.isFinite(told) && told > limit) {
    await res.body?.cancel().catch(() => {});
    return null;
  }
  if (!res.body) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

/** One picked file, fetched and checked against the same rules as a file from the computer. */
export async function pickedToFile(doc: PickedDoc, token: string, fetcher: Fetcher = (u, i) => fetch(u, i)): Promise<Fetched> {
  const wanted = downloadName(doc.name, doc.mimeType);
  let name: string;
  try {
    name = cleanFileName(wanted);
  } catch (e) {
    return { name: wanted, refusal: (e as Error).message };
  }
  if (!FILE_ID.test(doc.id)) return { name, refusal: NOT_SENT };
  const known = Number(doc.sizeBytes);
  const early = refusalFor(name, Number.isFinite(known) && known > 0 ? known : 1);
  if (early) return { name, refusal: early };

  const exportAs = exportMimeFor(doc.mimeType);
  const url = exportAs
    ? `${FILES_API}${doc.id}/export?mimeType=${encodeURIComponent(exportAs)}`
    : `${FILES_API}${doc.id}?alt=media`;
  let res: Response;
  try {
    res = await fetcher(url, {
      headers: { Authorization: `Bearer ${token}` },
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
    });
  } catch {
    return { name, refusal: NOT_SENT };
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    return { name, refusal: res.status === 403 ? NOT_ALLOWED : NOT_SENT };
  }
  const body = await readCapped(res, MAX_FILE_BYTES).catch(() => undefined);
  if (body === undefined) return { name, refusal: NOT_SENT };
  if (body === null) return { name, refusal: tooBig() };
  const late = refusalFor(name, body.byteLength);
  if (late) return { name, refusal: late };
  const kind = FILE_KINDS[kindOf(name) as string];
  return { file: new File([body as BlobPart], name, { type: kind.mime }) };
}
