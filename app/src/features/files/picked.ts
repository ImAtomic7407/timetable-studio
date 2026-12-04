import { FILE_KINDS, MAX_CAPTION, MAX_FILES_PER_POST, kindOf, refusalFor } from "@core";
import type { FileOut, FileRef } from "./types";

/**
 * The files a teacher has picked for one post, before anything is sent. Plain rules, kept out of the
 * screen so they can be checked without a browser. The server checks everything again.
 * Design: docs/superpowers/specs/2026-11-25-drive-upload-design.md.
 */

export type PickedFrom = "phone" | "computer" | "drive" | "saved";

export type Picked = {
  key: string;
  /** A file picked now; absent for a `saved` row (already on the post). */
  file?: File;
  /** The id of a file already on the post (when editing). */
  fileId?: string;
  /** A saved row's name as the post has it, so a rename can be told apart. */
  savedName?: string;
  name: string;
  sizeBytes: number;
  kind: string;
  from: PickedFrom;
  caption: string;
  /** Why this row can't be added, in plain words, or null. */
  refusal: string | null;
  /** The small copy of a picture; null when there is none (the post still goes). */
  preview: Blob | null;
};

export const TOO_MANY = `Only ${MAX_FILES_PER_POST} files per post`;
const REFUSED_ROWS = "Remove the files that can't be added";
const NEED_ONE = "Add at least one file";
const LONG_CAPTION = `A caption can have ${MAX_CAPTION} letters at most`;

let counter = 0;
const newKey = () => `p${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** A row's own refusal (its name, kind, size), apart from the limit on how many. */
const ownRefusal = (p: Picked): string | null =>
  p.from === "saved" && p.name === p.savedName ? null : refusalFor(p.name, p.sizeBytes);

/** The list again with the limit applied by position: rows past the tenth are refused, the rest keep their own refusal. */
function settle(list: Picked[]): Picked[] {
  return list.map((p, i) => {
    const own = ownRefusal(p);
    const refusal = own ?? (i >= MAX_FILES_PER_POST ? TOO_MANY : null);
    return refusal === p.refusal ? p : { ...p, refusal };
  });
}

/** Put newly chosen files at the end of the list. Rows past the 10th stay in the list, refused. */
export function addPicked(list: Picked[], files: File[], from: PickedFrom): Picked[] {
  const added: Picked[] = files.map((file) => ({
    key: newKey(), file, name: file.name, sizeBytes: file.size, kind: kindOf(file.name) ?? "", from,
    caption: "", refusal: null, preview: null,
  }));
  return settle([...list, ...added]);
}

export const removePicked = (list: Picked[], key: string): Picked[] => settle(list.filter((p) => p.key !== key));

/** A file name split at its last dot: `Unit 3.pdf` is `Unit 3` + `pdf`; no dot, no ending. */
export function splitName(name: string): { base: string; ext: string } {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? { base: name.slice(0, dot), ext: name.slice(dot + 1) } : { base: name, ext: "" };
}

/**
 * Give one row a new name before its ending; the ending (the file's type) never changes, and the same
 * ending typed again is not doubled. An empty name changes nothing. The server checks it again.
 */
export function renamePicked(list: Picked[], key: string, base: string): Picked[] {
  const row = list.find((p) => p.key === key);
  if (!row) return list;
  const { ext } = splitName(row.name);
  let b = base.trim();
  if (ext && b.toLowerCase().endsWith(`.${ext.toLowerCase()}`)) b = b.slice(0, -(ext.length + 1)).trim();
  if (!b) return list;
  const name = ext ? `${b}.${ext}` : b;
  if (name === row.name) return list;
  return settle(list.map((p) => (p.key === key ? { ...p, name } : p)));
}

export const setCaption = (list: Picked[], key: string, caption: string): Picked[] =>
  list.map((p) => (p.key === key ? { ...p, caption } : p));

export const setPreview = (list: Picked[], key: string, preview: Blob | null): Picked[] =>
  list.map((p) => (p.key === key ? { ...p, preview } : p));

/** The hint text that stops the Send button, or null when the list is fine. */
export function readyToSend(list: Picked[], needOne: boolean): string | null {
  if (list.some((p) => p.refusal)) return REFUSED_ROWS;
  if (list.some((p) => p.caption.length > MAX_CAPTION)) return LONG_CAPTION;
  if (needOne && list.length === 0) return NEED_ONE;
  return null;
}

export function fromWords(from: PickedFrom): string {
  switch (from) {
    case "phone": return "This phone";
    case "computer": return "This computer";
    case "drive": return "Drive";
    case "saved": return "Already added";
  }
}

/** The short label on a row with no picture: the file's ending in capitals. */
export const badgeOf = (kind: string): string => (kind ? kind.toUpperCase() : "FILE");

export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

/** The colour family of a file's badge: PDF, picture, Word/Excel/PowerPoint, or anything else. */
export function badgeTone(kind: string): "pdf" | "img" | "doc" | "other" {
  if (kind === "pdf") return "pdf";
  if (FILE_KINDS[kind]?.picture) return "img";
  if (["doc", "docx", "ppt", "pptx", "xls", "xlsx"].includes(kind)) return "doc";
  return "other";
}

/** The files already on a post, as rows to start editing from. */
export function savedRows(files: FileOut[]): Picked[] {
  return files.map((f) => ({
    key: f.id, fileId: f.id, name: f.name, savedName: f.name, sizeBytes: f.sizeBytes, kind: f.kind, from: "saved" as const,
    caption: f.caption, refusal: null, preview: null,
  }));
}

/**
 * How the post names its files, in the teacher's order: a file already on it by `fileId`, a new one by
 * the `uploadId` it was given (`uploaded`: row key to upload id). Never names a file that was not uploaded.
 */
export function fileRefs(list: Picked[], uploaded: Record<string, string>): FileRef[] {
  return list.map((p) => {
    if (p.fileId) {
      return p.savedName !== undefined && p.name !== p.savedName
        ? { fileId: p.fileId, caption: p.caption, name: p.name }
        : { fileId: p.fileId, caption: p.caption };
    }
    const uploadId = uploaded[p.key];
    if (!uploadId) throw new Error(`${p.name} was not uploaded`);
    return { uploadId, caption: p.caption };
  });
}

/** One try at sending a post. Its key stays while the form is unchanged, so sending again after a lost reply is the same post. */
export type Attempt = { sig: string; key: string };
export function nextAttempt(prev: Attempt | null, sig: string, makeKey: () => string): Attempt {
  return prev && prev.sig === sig ? prev : { sig, key: makeKey() };
}
/** What is in the form, as one string: any change to it makes a new try (a changed file must never reuse an old key). */
export function attemptSignature(fields: Record<string, unknown>, list: Picked[]): string {
  return JSON.stringify([fields, list.map((p) => [p.key, p.fileId ?? "", p.name, p.sizeBytes, p.caption])]);
}
