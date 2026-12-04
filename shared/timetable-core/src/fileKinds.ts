/**
 * The files teachers may post (homework and study material), shared by the app
 * (to refuse before sending) and the server (which also checks the bytes,
 * backend/src/services/fileCheck.ts). Anything a browser could run (html, svg,
 * js) stays out. Design: docs/superpowers/specs/2026-11-25-drive-upload-design.md.
 */

export type FileKind = { mime: string; label: string; picture: boolean };

const kind = (mime: string, label: string, picture = false): FileKind => ({ mime, label, picture });

export const FILE_KINDS: Record<string, FileKind> = {
  pdf: kind("application/pdf", "PDF"),
  doc: kind("application/msword", "Word file"),
  docx: kind("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "Word file"),
  ppt: kind("application/vnd.ms-powerpoint", "PowerPoint file"),
  pptx: kind("application/vnd.openxmlformats-officedocument.presentationml.presentation", "PowerPoint file"),
  xls: kind("application/vnd.ms-excel", "Excel file"),
  xlsx: kind("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Excel file"),
  txt: kind("text/plain; charset=utf-8", "text file"),
  md: kind("text/markdown; charset=utf-8", "Markdown file"),
  csv: kind("text/csv; charset=utf-8", "CSV file"),
  png: kind("image/png", "PNG picture", true),
  jpg: kind("image/jpeg", "JPG picture", true),
  jpeg: kind("image/jpeg", "JPG picture", true),
  webp: kind("image/webp", "WEBP picture", true),
  zip: kind("application/zip", "ZIP file"),
};

export const ALLOWED_EXTENSIONS = Object.keys(FILE_KINDS);
/** For `<input type="file" accept=…>`. */
export const FILE_ACCEPT = ALLOWED_EXTENSIONS.map((e) => `.${e}`).join(",");

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_FILES_PER_POST = 10;
export const MAX_CAPTION = 200;
export const MAX_FILE_NAME = 150;
/** A picture's small copy for lists: longest side 480 px, JPEG. */
export const MAX_PREVIEW_BYTES = 150 * 1024;
export const PREVIEW_SIDE = 480;

const extOf = (name: string) => {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
};

/** The kind from the file's name ("md", "jpeg"…), or null when it is not allowed. */
export function kindOf(name: string): string | null {
  const ext = extOf(name);
  return FILE_KINDS[ext] ? ext : null;
}

const notAllowed = () => `That kind of file is not allowed. Use one of: ${ALLOWED_EXTENSIONS.join(", ")}`;
const isHeic = (name: string) => ["heic", "heif"].includes(extOf(name));

/** The name without folders or control letters; throws with the words to show. */
export function cleanFileName(raw: string): string {
  const base = raw.replace(/\\/g, "/").split("/").pop() ?? "";
  // eslint-disable-next-line no-control-regex
  const name = base.replace(/[\u0000-\u001f\u007f"]/g, "").trim();
  if (!name || name.startsWith(".")) throw new Error("The file needs a name");
  if (name.length > MAX_FILE_NAME) throw new Error(`The file name is too long (${MAX_FILE_NAME} letters at most)`);
  if (isHeic(name)) throw new Error("Save the photo as JPG first");
  if (!kindOf(name)) throw new Error(notAllowed());
  return name;
}

/** Why this file can't be added (to show on its row), or null when it can. */
export function refusalFor(name: string, size: number): string | null {
  try {
    cleanFileName(name);
  } catch (e) {
    return (e as Error).message;
  }
  if (size <= 0) return "The file is empty";
  if (size > MAX_FILE_BYTES) return `The file is too big (${Math.round(MAX_FILE_BYTES / 1048576)} MB at most)`;
  return null;
}
