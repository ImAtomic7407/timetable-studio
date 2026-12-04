import type { PostDraft } from "../../native/outbox";
import { addPicked, setPreview, type Picked } from "./picked";

type DraftFile = PostDraft["files"][number];

/** The new files of a form, as a post's files for the phone to keep (rows already on the post are left out). */
export function draftFiles(list: Picked[]): DraftFile[] {
  return list.filter((p): p is Picked & { file: File } => !!p.file).map((p) => ({ blob: p.file, name: p.name, caption: p.caption, preview: p.preview }));
}

/** A kept post's files as rows for the form again (Change date), with their captions and small copies. */
export function draftRows(files: DraftFile[]): Picked[] {
  let list = addPicked([], files.map((f) => new File([f.blob], f.name, { type: f.blob.type })), "phone");
  list = list.map((p, i) => ({ ...p, caption: files[i].caption }));
  for (const [i, f] of files.entries()) if (f.preview) list = setPreview(list, list[i].key, f.preview);
  return list;
}
