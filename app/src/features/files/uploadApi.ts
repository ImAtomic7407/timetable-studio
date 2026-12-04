import { fileKey } from "@core";
import { apiRequest } from "../../data/api/apiClient";
import { fileRefs, type Picked } from "./picked";
import type { FileRef, UploadOut } from "./types";

/**
 * Sending one file to the college: raw bytes to `/api/uploads?name=`, then the picture's small copy.
 * Used by the forms (online) and by the phone's kept posts (native/outbox.ts). The server checks the
 * name, kind, size and the bytes themselves; a refusal comes back in its own words.
 */

export type UploadPart = { body: Blob; name: string; preview: Blob | null };

/**
 * Upload one file. `key` (an Idempotency-Key) makes a repeat after a lost reply give the same upload
 * back instead of a second one. The small copy is a nicety: if it cannot be sent, the file is still
 * uploaded and students see its badge instead.
 */
export async function uploadBlob(part: UploadPart, key?: string): Promise<UploadOut> {
  const headers: Record<string, string> = { "Content-Type": part.body.type || "application/octet-stream" };
  if (key) headers["Idempotency-Key"] = key;
  const made = await apiRequest<UploadOut>(`/api/uploads?name=${encodeURIComponent(part.name)}`, { method: "POST", body: part.body, headers });
  if (part.preview) {
    try {
      await apiRequest<void>(`/api/uploads/${encodeURIComponent(made.id)}/preview`, {
        method: "PUT", body: part.preview, headers: { "Content-Type": "image/jpeg" },
      });
    } catch { /* no small copy: the post still goes */ }
  }
  return made;
}

/**
 * Upload the files a post has picked now (rows already on the post are left alone), one at a time, and
 * name all of them in the teacher's order. File number i of the post carries the key `<key>_f<i>` (`fileKey`), so
 * sending the same post again after a lost reply stores nothing twice.
 */
export async function uploadNew(
  list: Picked[], key: string, up: (p: UploadPart, key?: string) => Promise<UploadOut> = uploadBlob,
): Promise<FileRef[]> {
  const uploaded: Record<string, string> = {};
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    if (p.fileId || !p.file) continue;
    uploaded[p.key] = (await up({ body: p.file, name: p.name, preview: p.preview }, fileKey(key, i))).id;
  }
  return fileRefs(list, uploaded);
}

/** Whether the college has set up Google Drive; off when it cannot be read. */
export async function driveConfig(): Promise<{ enabled: boolean }> {
  try {
    const c = await apiRequest<{ enabled?: boolean }>("/api/drive/config");
    return { enabled: c?.enabled === true };
  } catch {
    return { enabled: false };
  }
}
