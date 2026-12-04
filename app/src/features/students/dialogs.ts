import type { Student } from "../../data/api/students";

/**
 * What the Students page has open over the list. A form opened from a
 * student's page remembers it (`back`), so closing the form returns there.
 */
export type Dialog =
  | null
  | { kind: "add" }
  | { kind: "list" }
  | { kind: "waiting" }
  | { kind: "scan" }
  | { kind: "profile"; id: string }
  | { kind: "edit" | "status"; student: Student; back?: string };

/** The edit or status form for a student, remembering the page it came from. */
export function formFrom(kind: "edit" | "status", student: Student, back?: string): Dialog {
  return back ? { kind, student, back } : { kind, student };
}

/**
 * Where closing a form leads: the student's page it came from, else the list.
 * Anything that is not a form is left open, so a late second close cannot shut
 * the page the form already went back to.
 */
export function closeForm(d: Dialog): Dialog {
  if (!d || (d.kind !== "edit" && d.kind !== "status")) return d;
  return d.back ? { kind: "profile", id: d.back } : null;
}

/** After a save: back to the student's page for a form opened there, else everything closes. */
export function afterSave(d: Dialog): Dialog {
  return d && (d.kind === "edit" || d.kind === "status") ? closeForm(d) : null;
}
