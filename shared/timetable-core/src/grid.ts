import { type Day, type GridConfig, type Section, type CellKey } from "./types";

export const cellKey = (sectionId: string, day: Day, period: number): CellKey =>
  `${sectionId}|${day}|${period}`;

export const parseCellKey = (k: CellKey) => {
  const [sectionId, day, periodStr] = k.split("|");
  return { sectionId, day: day as Day, period: Number(periodStr) };
};

/**
 * Checks if a (year, day, period) slot exists according to the grid rules in D1/§5.5.
 * A slot (section, day, p) exists iff p <= min(lastPeriodByYear[year] ?? max, lastPeriodByDay[day] ?? max).
 */
export function slotExists(
  grid: GridConfig,
  year: number | string,
  day: Day,
  period: number
): boolean {
  if (!grid.days.includes(day)) return false;
  const maxPeriodConfigured = grid.periods.length;
  const yearCap = grid.lastPeriodByYear[String(year)] ?? maxPeriodConfigured;
  const dayCap = grid.lastPeriodByDay[day] ?? maxPeriodConfigured;
  const maxPeriod = Math.min(yearCap, dayCap);
  return period >= 1 && period <= maxPeriod;
}

export function slotsForSection(
  grid: GridConfig,
  section: Section
): { day: Day; period: number }[] {
  const slots: { day: Day; period: number }[] = [];
  for (const day of grid.days) {
    for (const p of grid.periods) {
      if (slotExists(grid, section.year, day, p.n)) {
        slots.push({ day, period: p.n });
      }
    }
  }
  return slots;
}

export function periodTime(
  grid: GridConfig,
  period: number
): { n: number; start: string; end: string } | undefined {
  return grid.periods.find((p) => p.n === period);
}
