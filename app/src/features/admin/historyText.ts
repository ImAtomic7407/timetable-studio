import { stampFull } from "./auditText";

/** One change as the server lists it (`GET /api/history`): the summary only, never what the rows held. */
export type ChangeRow = {
  id: string;
  at: string;
  actorName: string | null;
  area: string;
  action: string;
  summary: string;
  count: number;
  undoOfId: string | null;
  undoneAt: string | null;
  undoneByName: string | null;
  canUndo: boolean;
};

/** How long a change can be undone; the server lets go of it after this. */
export const KEEP_DAYS = 30;

export const CHANGE_AREAS = [
  { key: "", label: "Everything" },
  { key: "students", label: "Students" },
  { key: "accounts", label: "Accounts" },
  { key: "roles", label: "Roles" },
  { key: "timetables", label: "Timetables" },
] as const;

/** What the last column says about a change: an Undo button, or why there is none. */
export function undoState(c: ChangeRow): { kind: "undo" } | { kind: "note"; text: string; title?: string } {
  if (c.undoneAt) return { kind: "note", text: `Undone by ${c.undoneByName ?? "a removed account"}`, title: stampFull(c.undoneAt) };
  if (c.canUndo) return { kind: "undo" };
  return { kind: "note", text: `Older than ${KEEP_DAYS} days` };
}

/** The line under the summary in the undo window: what will happen, in plain words. */
export function undoPromise(c: ChangeRow): string {
  const what = c.undoOfId ? "This puts back what the earlier undo took away." : "Everything this change did goes back as it was.";
  return `${what} It works only if nothing it touched has been changed since. The undo is kept too, so it can be undone again within ${KEEP_DAYS} days.`;
}
