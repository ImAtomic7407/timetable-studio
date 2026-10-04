/**
 * Alternatives for one corner of the week.
 *
 * Nothing here writes. A variation is a proposal: the person sees what would
 * change, and applies it — or does not — through the ordinary slot save, which
 * already carries the version check, the audit line and undo.
 */
import { PrismaClient } from "@prisma/client";
import {
  applySolverOutput,
  applyFixedBlocks,
  buildVariationInput,
  variationChanges,
  evaluate,
  type Cell,
  type CellKey,
  type Timetable,
  type VariationRequest,
} from "@core";
import { mapDbToTimetable } from "./repository";
import { runSolverProcess } from "./solverProcess";
import { NotFoundError, ValidationError } from "../errors.js";

/** Long enough to find something better, short enough that nobody walks away. */
const DEFAULT_SECONDS = 20;
const MAX_SECONDS = 60;
const MAX_OPTIONS = 5;

export type VariationOption = {
  seed: number;
  outcome: string;
  /** Only the periods that differ from the week as it stands. */
  changes: Record<CellKey, Cell>;
  changedCount: number;
  hardRulesBroken: number;
  diagnostics: string[];
};

export type VariationResult = {
  timetableId: string;
  version: number;
  movableKeys: CellKey[];
  options: VariationOption[];
  /** Said plainly when the request cannot be answered at all. */
  refusal: string | null;
};

export async function proposeVariations(
  prisma: PrismaClient,
  timetableId: string,
  req: VariationRequest & { count?: number }
): Promise<VariationResult> {
  const row = await prisma.timetable.findUnique({ where: { id: timetableId } });
  if (!row) throw new NotFoundError("Timetable", timetableId);
  const timetable: Timetable = mapDbToTimetable(row);
  const current = applyFixedBlocks(timetable.config, timetable.cells);

  const seconds = Math.min(req.timeLimitSeconds ?? DEFAULT_SECONDS, MAX_SECONDS);
  const count = Math.min(Math.max(req.count ?? 3, 1), MAX_OPTIONS);

  const { movableKeys } = buildVariationInput(timetable.config, current, req);
  if (movableKeys.length === 0) {
    throw new ValidationError(
      "Nothing in this timetable can move under those choices. Pick a class, a subject or a teacher whose periods are not pinned or fixed."
    );
  }

  const options: VariationOption[] = [];
  const seen = new Set<string>();
  let refusal: string | null = null;

  for (let n = 0; n < count; n++) {
    const seed = (req.seed ?? 1) + n * 7919;
    const { input } = buildVariationInput(timetable.config, current, {
      ...req, seed, timeLimitSeconds: seconds,
    });

    const output = await runSolverProcess(input, { timeoutMs: (seconds + 20) * 1000 });
    if (output.outcome === "INFEASIBLE") {
      refusal = req.ripple === "none"
        ? "There is no way to arrange those periods without moving anything else. Allow a few other periods to shift, or ask for less."
        : "There is no way to arrange those periods at all. Ask for less, or free up a pinned period.";
      break;
    }
    if (output.outcome !== "OPTIMAL" && output.outcome !== "FEASIBLE") {
      refusal = output.diagnostics?.[0] ?? "The generator could not answer that.";
      break;
    }

    const next = applyFixedBlocks(timetable.config, applySolverOutput({}, output, timetable.config));
    const diff = variationChanges(current, next);
    if (diff.length === 0) continue;

    // Two seeds often find the same better week; show it once.
    const signature = diff.map((d) => `${d.key}=${d.after?.subjectId ?? ""}`).join(",");
    if (seen.has(signature)) continue;
    seen.add(signature);

    const changes: Record<CellKey, Cell> = {};
    for (const d of diff) changes[d.key] = d.after ?? emptyish(current[d.key]);

    const violations = evaluate({
      cells: next,
      sections: timetable.config.sections,
      subjects: Object.fromEntries(timetable.config.subjects.map((s) => [s.id, s])),
      teachers: Object.fromEntries(timetable.config.teachers.map((t) => [t.id, t])),
      batchSubjects: timetable.config.batchSubjects,
      sharedRoomIds: new Set(timetable.config.rooms.filter((r) => r.shared).map((r) => r.id)),
      labRoomIds: new Set(timetable.config.rooms.filter((r) => r.kind === "lab").map((r) => r.id)),
      rules: Object.fromEntries(timetable.config.rules.map((r) => [r.id, r])),
      grid: timetable.config.grid,
    });

    options.push({
      seed,
      outcome: output.outcome,
      changes,
      changedCount: diff.length,
      hardRulesBroken: violations.filter((v) => v.weight >= 100).length,
      diagnostics: output.diagnostics ?? [],
    });
  }

  if (options.length === 0 && !refusal) {
    refusal = "The week is already the best arrangement of those periods — nothing moved.";
  }

  return {
    timetableId,
    version: timetable.version ?? 1,
    movableKeys,
    options: options.sort((a, b) => a.changedCount - b.changedCount),
    refusal,
  };
}

/** A period the variation empties out. */
const emptyish = (before: Cell | undefined): Cell => ({
  subjectId: null,
  teacherId: null,
  roomId: null,
  locked: false,
  note: before?.note ?? "",
});
