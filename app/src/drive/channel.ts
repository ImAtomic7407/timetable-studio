/**
 * The line between a post's tab and the Google Drive tab (`/drive.html`). Both are
 * the same site, so a BroadcastChannel named by a random id joins them without an
 * opener link. Only picked files cross it, never a Google token: the token stays
 * in the Drive tab's memory. Design: docs/superpowers/specs/2026-11-25-drive-upload-design.md.
 */

const ID_LETTERS = 24;
const MAX_FILES = 10;

export type DriveMsg =
  | { v: 1; t: "ready?" }
  | { v: 1; t: "here" }
  | { v: 1; t: "files"; files: File[] }
  | { v: 1; t: "got"; count: number };

/** 24 random URL-safe letters (18 random bytes). */
export function newChannelId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array((ID_LETTERS * 3) / 4));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_");
}

export const channelName = (id: string) => `tts-drive:${id}`;

const ID_RE = new RegExp(`^#c=([A-Za-z0-9_-]{${ID_LETTERS}})$`);

/** The id from the Drive tab's address (`#c=<id>`), or null. */
export function idFromHash(hash: string): string | null {
  return ID_RE.exec(hash)?.[1] ?? null;
}

/** A message from the other tab, rebuilt with only the fields it may carry; null when it is anything else. */
export function readDriveMsg(x: unknown): DriveMsg | null {
  if (!x || typeof x !== "object") return null;
  const m = x as Record<string, unknown>;
  if (m.v !== 1) return null;
  switch (m.t) {
    case "ready?":
    case "here":
      return { v: 1, t: m.t };
    case "got":
      return Number.isInteger(m.count) && (m.count as number) >= 0 ? { v: 1, t: "got", count: m.count as number } : null;
    case "files": {
      const files = m.files;
      if (!Array.isArray(files) || !files.length || files.length > MAX_FILES) return null;
      if (!files.every((f) => f instanceof File)) return null;
      return { v: 1, t: "files", files: [...files] };
    }
    default:
      return null;
  }
}
