import type { Timetable, TimetableAccess, TimetableConfig, TimetableStatus } from "../../../domain/types";

const STATUSES: readonly TimetableStatus[] = ["draft", "finalized", "published", "archived"];

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** One row of `GET /api/timetables`: enough to find the timetable, not its contents. */
export type TimetableSummaryDTO = { id: string };

export function isSummary(v: unknown): v is TimetableSummaryDTO {
  return isRecord(v) && typeof v.id === "string";
}

function isConfig(v: unknown): v is TimetableConfig {
  return isRecord(v) && Array.isArray(v.sections) && Array.isArray(v.teachers)
    && Array.isArray(v.batchSubjects) && Array.isArray(v.rules) && isRecord(v.grid);
}

/**
 * The server stores a timetable in the app's own shape, so mapping is a check
 * rather than a translation: anything that is not a whole timetable is refused
 * here instead of breaking a page later.
 */
export function toAppTimetable(v: unknown): Timetable {
  if (!isRecord(v) || typeof v.id !== "string" || typeof v.name !== "string"
    || typeof v.status !== "string" || !STATUSES.includes(v.status as TimetableStatus)
    || !isRecord(v.cells) || !isConfig(v.config)) {
    throw new Error("The server sent a timetable this app cannot read");
  }
  const text = (x: unknown, fallback: string) => (typeof x === "string" ? x : fallback);
  const idOrNull = (x: unknown) => (typeof x === "string" ? x : null);
  return {
    id: v.id,
    name: v.name,
    note: text(v.note, ""),
    status: v.status as TimetableStatus,
    version: typeof v.version === "number" ? v.version : 1,
    createdAt: text(v.createdAt, ""),
    updatedAt: text(v.updatedAt, ""),
    createdBy: text(v.createdBy, ""),
    basedOnId: idOrNull(v.basedOnId),
    basedOnName: idOrNull(v.basedOnName),
    configFromId: idOrNull(v.configFromId),
    configFromName: idOrNull(v.configFromName),
    cells: v.cells as Timetable["cells"],
    config: v.config,
    lastGeneration: isRecord(v.lastGeneration) ? (v.lastGeneration as Timetable["lastGeneration"]) : null,
    access: toAccess(v.access),
  };
}

/** Who may change it. Anything unreadable counts as "you may not": the server refuses the write anyway. */
export function toAccess(v: unknown): TimetableAccess | undefined {
  if (v === undefined) return undefined;
  if (!isRecord(v)) return { canEdit: false, canChoose: false, editAccess: "LISTED", editors: [] };
  const editors = Array.isArray(v.editors)
    ? v.editors.filter((e): e is { id: string; name: string } => isRecord(e) && typeof e.id === "string" && typeof e.name === "string")
      .map((e) => ({ id: e.id, name: e.name }))
    : [];
  return { canEdit: v.canEdit === true, canChoose: v.canChoose === true, editAccess: v.editAccess === "OPEN" ? "OPEN" : "LISTED", editors };
}
