import type { Timetable, TimetableAccess } from "../../domain/types";

/**
 * Who may change a timetable, as the server said it (docs/design-registrar-and-history.md §3).
 * The screen hides what this person cannot do; the server refuses it anyway.
 * The browser-only demo sends no `access`, and there everyone with the permission may.
 */
export const mayChangeTimetable = (t: Pick<Timetable, "access"> | null | undefined) => t?.access?.canEdit !== false;

/** The line shown on a timetable this person may look at but not change, or null. */
export function readOnlyNote(t: Pick<Timetable, "access" | "status"> | null | undefined): string | null {
  if (!t || mayChangeTimetable(t) || t.status === "published") return null;
  const who = listedNames(t.access!);
  return who
    ? `Only ${who} and the developer may change it. You can look at everything, settings included, and copy it into a draft of your own.`
    : "Only the developer may change it. You can look at everything, settings included, and copy it into a draft of your own.";
}

/** "Rekha", "Rekha and Sara", "Rekha, Sara and 3 more". */
export function listedNames(a: TimetableAccess): string {
  const names = a.editors.map((e) => e.name);
  if (names.length <= 2) return names.join(" and ");
  return `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
}

/** What the editor-list window says about the choice now made. */
export function accessSummary(editAccess: TimetableAccess["editAccess"], count: number): string {
  if (editAccess === "OPEN") return "Anyone whose role may change timetables can change this one.";
  if (!count) return "Only the developer can change this one.";
  return `The developer and ${count === 1 ? "1 person" : `${count} people`} on the list can change this one.`;
}
