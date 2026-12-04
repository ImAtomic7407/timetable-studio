import { readyToSend, sizeText, type Picked } from "../files/picked";
import type { FileOut, FileRef } from "../files/types";
import type { PostDraft } from "../../native/outbox";

/**
 * The rules of the Material screen, kept out of the component so they can be
 * checked without a browser. Mirrors backend/src/services/materials.ts: the
 * server decides; these only stop a post that would be refused anyway.
 * The rules for the files themselves are in `features/files/picked.ts`.
 */

export const MAX_TITLE = 120;
export const MAX_NOTE = 300;

export { sizeText };

export type TeachingClass = { id: string; name: string; year: number; stream: string; subjects: string[] };
/** One post of study material: a name, a note for all its files, and the files in the teacher's order. */
export type Material = {
  id: string; title: string; note: string; files: FileOut[]; classIds: string[]; createdAt: string; updatedAt: string;
  /** Each class's name from the server, also one no longer taught; missing in an older kept copy. */
  classNameOf?: Record<string, string>;
};

export const extOf = (name: string) => (name.includes(".") ? name.split(".").pop()!.toLowerCase() : "");

/** A name to start from: the file's own, without its ending. */
export const titleFromFile = (name: string) => name.replace(/\.[^.]+$/, "");

/** Pictures and PDFs can be read in the browser; the rest are saved. */
export const canView = (f: Pick<FileOut, "mimeType">) => /^(application\/pdf|image\/)/.test(f.mimeType);

/** Who can see it, in words: the class names, or "All your classes". */
export function audienceText(ids: string[], classes: TeachingClass[], named: Record<string, string> = {}): string {
  const known = new Map([...Object.entries(named), ...classes.map((c) => [c.id, c.name] as const)]);
  if (classes.length > 1 && ids.length === classes.length && classes.every((c) => ids.includes(c.id))) return "All your classes";
  return ids.map((id) => known.get(id) ?? id).join(" · ");
}

/** What the Share button needs before it turns on, as a plain sentence, or null when ready. */
export function shareProblem(d: { picked: Picked[]; title: string; note: string; classIds: string[] }): string | null {
  const files = readyToSend(d.picked, true);
  if (files) return files;
  if (d.title.length > MAX_TITLE) return `The title is too long (${MAX_TITLE} letters at most).`;
  if (d.note.length > MAX_NOTE) return `The note is too long (${MAX_NOTE} letters at most).`;
  if (!d.classIds.length) return "Choose who can see it.";
  return null;
}

/** What a new post sends once its files are up: trimmed texts, the classes, and the files in order. */
export function materialBody(
  d: { title: string; note: string; classIds: string[]; picked: Picked[] }, files: FileRef[],
): { title: string; note: string; classIds: string[]; files: FileRef[] } {
  const title = d.title.trim() || (d.picked[0] ? titleFromFile(d.picked[0].name) : "");
  return { title, note: d.note.trim(), classIds: d.classIds, files };
}

/** A new post as the phone keeps it when it cannot be sent yet: the same texts, the files in order, and the class words for its waiting row. */
export function materialPost(
  d: { title: string; note: string; classIds: string[]; picked: Picked[] }, files: PostDraft["files"], label: string,
): PostDraft {
  const { files: _none, ...body } = materialBody(d, []);
  return { area: "material", body, files, label };
}

/** The query that rides with a file kept the old way (one file per post). */
export function uploadQuery(d: { fileName: string; title?: string; note?: string; classIds?: string[] }): string {
  const q = new URLSearchParams({ name: d.fileName });
  if (d.title?.trim()) q.set("title", d.title.trim());
  if (d.note?.trim()) q.set("note", d.note.trim());
  if (d.classIds) q.set("classes", d.classIds.join(","));
  return q.toString();
}

/** Newest change first; the server already sorts, this keeps it so after a local edit. */
export const newestFirst = (list: Material[]) => [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

/** Swap one material into the list (after a rename or new files) without refetching. */
export const withMaterial = (list: Material[], m: Material) =>
  newestFirst(list.some((x) => x.id === m.id) ? list.map((x) => (x.id === m.id ? m : x)) : [m, ...list]);
