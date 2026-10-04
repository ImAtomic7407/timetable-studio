/**
 * Blocks the college fixed itself, which the generator only has to work around.
 *
 * Two of them exist today, both on Saturday for first-semester classes:
 * Foundation & Mentoring at period 3, taken by the class's own guide teacher
 * and unchanged for the whole year, and the Activity gathering at period 4,
 * where those classes sit together in one hall with nobody timetabled against
 * them. Saturday ends when Activity does.
 *
 * They are ordinary cells that happen to be locked, so everything that already
 * understands a locked cell — the editor, the solver, undo, printing — needs no
 * new idea to handle them.
 */
import { cellKey } from "./grid";
import { type Cell, type CellKey, type TimetableConfig, type BatchSubject } from "./types";

/** Every fixed placement in the setup, as (batch subject, slot) pairs. */
export function fixedPlacements(config: TimetableConfig): {
  batch: BatchSubject;
  day: string;
  period: number;
  key: CellKey;
}[] {
  const out: { batch: BatchSubject; day: string; period: number; key: CellKey }[] = [];
  for (const bs of config.batchSubjects) {
    for (const slot of bs.fixedSlots ?? []) {
      out.push({
        batch: bs,
        day: slot.day,
        period: slot.period,
        key: cellKey(bs.sectionId, slot.day, slot.period),
      });
    }
  }
  return out;
}

/** The cells those placements make. Locked, because nobody may move them. */
export function fixedCells(config: TimetableConfig): Record<CellKey, Cell> {
  const cells: Record<CellKey, Cell> = {};
  for (const p of fixedPlacements(config)) {
    cells[p.key] = {
      subjectId: p.batch.subjectId,
      teacherId: p.batch.teacherId,
      roomId: p.batch.roomId,
      locked: true,
      note: p.batch.note ?? "",
    };
  }
  return cells;
}

/**
 * Stamp the fixed blocks over a week. They win: a week that has drifted — an
 * import, an older draft, a hand edit that should never have been possible —
 * comes back with them in place.
 */
export function applyFixedBlocks(
  config: TimetableConfig,
  cells: Record<CellKey, Cell>
): Record<CellKey, Cell> {
  const fixed = fixedCells(config);
  if (Object.keys(fixed).length === 0) return cells;
  return { ...cells, ...fixed };
}

/** True when this slot is one the college fixed, so the editor must not offer it. */
export function isFixedSlot(
  config: TimetableConfig,
  sectionId: string,
  day: string,
  period: number
): boolean {
  const key = cellKey(sectionId, day as never, period);
  return fixedPlacements(config).some((p) => p.key === key);
}

/** The subject ids that only ever appear in fixed blocks. */
export function fixedSubjectIds(config: TimetableConfig): Set<string> {
  return new Set(
    config.subjects.filter((s) => s.kind === "fixed").map((s) => s.id)
  );
}
