import { cellKey, slotExists } from "./grid";
import { type TimetableConfig, type Cell, type Day } from "./types";
import { type SolverSlot } from "./solverInput";
import { loadCsSchoolConfig } from "./csSchool";

export type SolverPlacement = {
  sectionId: string;
  slotId: number;
  subjectId: string;
  teacherId: string | null;
  roomId: string | null;
};

export type SolverOutputV2 = {
  outcome: "OPTIMAL" | "FEASIBLE" | "INFEASIBLE" | "UNKNOWN" | "ERROR";
  placements: SolverPlacement[];
  score: number | null;
  breakdown: { ruleId: string; weight: number; penalty: number; count: number }[];
  hardRulesBroken: number;
  diagnostics: string[];
  seconds: number;
};

export function applySolverOutput(
  cells: Record<string, Cell>,
  output: SolverOutputV2,
  config: TimetableConfig
): Record<string, Cell> {
  const grid = config.grid || loadCsSchoolConfig().grid;

  // Build slot lookup from slotId -> { day, period }
  const slots: SolverSlot[] = [];
  let i = 0;
  for (const day of grid.days) {
    for (const p of grid.periods) {
      slots.push({ i, day, period: p.n });
      i++;
    }
  }

  const slotMap = new Map<number, { day: Day; period: number }>();
  for (const s of slots) {
    slotMap.set(s.i, { day: s.day, period: s.period });
  }

  const nextCells: Record<string, Cell> = {};

  // Preserve existing locked cells
  for (const [k, cell] of Object.entries(cells)) {
    if (cell.locked) {
      nextCells[k] = { ...cell };
    }
  }

  // Populate generated placements
  if (output.outcome === "OPTIMAL" || output.outcome === "FEASIBLE") {
    for (const p of output.placements) {
      const slot = slotMap.get(p.slotId);
      if (!slot) continue;

      const sec = config.sections.find((s) => s.id === p.sectionId);
      if (!sec || !slotExists(grid, sec.year, slot.day, slot.period)) continue;

      const k = cellKey(p.sectionId, slot.day, slot.period);
      // If cell is locked, keep the locked cell
      if (nextCells[k]?.locked) continue;

      nextCells[k] = {
        subjectId: p.subjectId,
        teacherId: p.teacherId,
        roomId: p.roomId,
        locked: false,
        note: "",
      };
    }
  }

  return nextCells;
}
