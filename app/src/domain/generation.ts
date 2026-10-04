import { slotExists, type GenerationSummary, type TimetableConfig } from "./types";

/** A generation that left a week in the grid, as opposed to one that could not. */
export const filledTheWeek = (s: GenerationSummary) => s.outcome === "OPTIMAL" || s.outcome === "FEASIBLE";

/** A week that was placed and breaks nothing set to 100 — the only kind worth calling a success. */
export const succeeded = (s: GenerationSummary) => filledTheWeek(s) && s.hardRulesBroken === 0;

/** What happened, in the words the registrar reads. */
export function describeOutcome(s: GenerationSummary): string {
  if (filledTheWeek(s) && s.hardRulesBroken > 0) {
    const n = s.hardRulesBroken;
    return `A week was placed, but ${n} rule${n === 1 ? "" : "s"} set to 100 ${n === 1 ? "is" : "are"} broken — open the conflicts before using it`;
  }
  switch (s.outcome) {
    case "OPTIMAL": return `Found the best week it could in ${s.seconds} s`;
    case "FEASIBLE": return s.seconds >= 175
      ? `Found the best week it could within the 3-minute limit (${s.seconds} s)`
      : `Found a good week in ${s.seconds} s — it stopped once no better one was turning up`;
    case "INFEASIBLE": return "No week can meet every rule set to 100";
    case "UNKNOWN": return "3 minutes ran out before any week was found — lower a rule set to 100 or ease the setup";
    default: return "Generating stopped before it finished";
  }
}

/**
 * Problems no amount of searching can get round, caught before anything is sent:
 * a class planned for more periods than its week holds, a teacher over their
 * weekly limit, lab classes with nowhere to hold them.
 */
export function preflight(config: TimetableConfig): string[] {
  const problems: string[] = [];
  const { grid } = config;

  for (const s of config.sections) {
    const slots = grid.days.reduce((n, d) => n + grid.periods.filter((p) => slotExists(grid, s.year, d, p.n)).length, 0);
    const planned = config.batchSubjects.filter((b) => b.sectionId === s.id).reduce((n, b) => n + b.weeklyCount, 0);
    if (planned > slots) problems.push(`${s.name} is planned for ${planned} periods, but its week holds ${slots}`);
  }

  for (const t of config.teachers) {
    if (t.pool) continue;
    const load = config.batchSubjects.filter((b) => b.teacherId === t.id).reduce((n, b) => n + b.weeklyCount, 0);
    if (load > t.maxPerWeek) problems.push(`${t.name} is given ${load} periods a week, over their limit of ${t.maxPerWeek}`);
  }

  const labSubjects = new Set(config.subjects.filter((s) => s.kind === "lab").map((s) => s.id));
  const labsPlanned = config.batchSubjects.some((b) => labSubjects.has(b.subjectId) && b.weeklyCount > 0);
  if (labsPlanned && !config.rooms.some((r) => r.kind === "lab")) {
    problems.push("Lab classes are planned, but there is no lab room to hold them");
  }
  return problems;
}
