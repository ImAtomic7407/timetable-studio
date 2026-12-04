import { PrismaClient, GenerationStatus } from "@prisma/client";
import {
  buildSolverInput,
  applySolverOutput,
  applyFixedBlocks,
  activeConfig,
  evaluate,
  type Timetable,
  type GenerationSummary,
} from "@core";
import { mapDbToTimetable } from "./repository";
import { runSolverProcess } from "./solverProcess";
import { ConflictError, NotFoundError, ServiceError } from "../errors.js";
import { recordSnaps, snapOf } from "../history.js";
import { assertCanEdit, assertMayEdit } from "./editRights.js";

/** The solver always searches for the best week and stops once it has proved it, or at this limit. */
export const MAX_GENERATE_SECONDS = 180;
/** Time on top of the search for building the model and writing the answer, before the process is killed. */
const SOLVER_GRACE_SECONDS = 30;

export class GenerationRunningError extends ServiceError {
  constructor() {
    super("This draft is already being generated — wait for it to finish", 409, "generation_running");
  }
}

export async function generateTimetable(
  prisma: PrismaClient,
  timetableId: string,
  user: { id: string; name: string },
  opts: { timeLimitSeconds?: number; seed?: number } = {}
): Promise<{ timetable: Timetable; run: any }> {
  await assertCanEdit(prisma, timetableId, user.id);
  const timeLimit = Math.min(opts.timeLimitSeconds ?? MAX_GENERATE_SECONDS, MAX_GENERATE_SECONDS);
  const timeoutMs = Number(process.env.SOLVER_TIMEOUT_MS) || (timeLimit + SOLVER_GRACE_SECONDS) * 1000;

  // A run still marked running after its whole time budget was cut off (the server stopped
  // mid-run). Close it, or it would refuse every later generate for this timetable.
  await prisma.generationRun.updateMany({
    where: {
      timetableId,
      status: GenerationStatus.RUNNING,
      startedAt: { lt: new Date(Date.now() - (MAX_GENERATE_SECONDS + SOLVER_GRACE_SECONDS) * 1000) },
    },
    data: { status: GenerationStatus.FAILED, error: "Stopped before it finished", finishedAt: new Date() },
  });

  // Guard: check if running run exists
  const existingRun = await prisma.generationRun.findFirst({
    where: { timetableId, status: GenerationStatus.RUNNING },
  });
  if (existingRun) {
    throw new GenerationRunningError();
  }

  const dbRow = await prisma.timetable.findUnique({ where: { id: timetableId } });
  if (!dbRow) throw new NotFoundError("Timetable", timetableId);

  if (dbRow.stage !== "DRAFT") {
    throw new ConflictError("Only a draft can be generated — duplicate this timetable to get one");
  }

  const currentTimetable = mapDbToTimetable(dbRow);
  const seed = opts.seed ?? 0;

  const solverInput = buildSolverInput(currentTimetable.config, currentTimetable.cells, {
    timeLimitSeconds: timeLimit,
    seed,
  });

  // Create GenerationRun row
  const runRow = await prisma.generationRun.create({
    data: {
      timetableId,
      status: GenerationStatus.RUNNING,
      input: solverInput as any,
      startedById: user.id,
    },
  });

  const startTime = Date.now();
  let solverOutput;
  let runError: string | null = null;

  try {
    solverOutput = await runSolverProcess(solverInput, { timeoutMs });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    runError = message;
    solverOutput = {
      outcome: "ERROR" as const,
      placements: [],
      score: null,
      breakdown: [],
      hardRulesBroken: 1,
      diagnostics: [message],
      seconds: Math.round((Date.now() - startTime) / 1000),
    };
  }

  const elapsedSeconds = Math.round((Date.now() - startTime) / 1000);
  const isSuccess = solverOutput.outcome === "OPTIMAL" || solverOutput.outcome === "FEASIBLE";

  // Evaluate final cells if successful
  let newCells = currentTimetable.cells;
  let hardRulesBroken = solverOutput.hardRulesBroken;

  if (isSuccess) {
    const live = activeConfig(currentTimetable.config);
    newCells = applyFixedBlocks(
      live,
      applySolverOutput(currentTimetable.cells, solverOutput, live)
    );
    const violations = evaluate({
      cells: newCells,
      sections: live.sections,
      subjects: Object.fromEntries(live.subjects.map((s) => [s.id, s])),
      teachers: Object.fromEntries(live.teachers.map((t) => [t.id, t])),
      batchSubjects: live.batchSubjects,
      sharedRoomIds: new Set(live.rooms.filter((r) => r.shared).map((r) => r.id)),
      labRoomIds: new Set(live.rooms.filter((r) => r.kind === "lab").map((r) => r.id)),
      rules: Object.fromEntries(live.rules.map((r) => [r.id, r])),
      grid: live.grid,
    });
    hardRulesBroken = violations.filter((v) => v.weight >= 100).length;
  }

  const genSummary: GenerationSummary = {
    at: new Date().toISOString(),
    by: user.name,
    outcome: solverOutput.outcome,
    seconds: elapsedSeconds,
    score: solverOutput.score,
    breakdown: solverOutput.breakdown || [],
    hardRulesBroken,
    diagnostics: solverOutput.diagnostics || [],
  };

  // Update GenerationRun
  await prisma.generationRun.update({
    where: { id: runRow.id },
    data: {
      status: isSuccess ? GenerationStatus.SUCCEEDED : GenerationStatus.FAILED,
      output: solverOutput as any,
      error: runError,
      finishedAt: new Date(),
    },
  });

  // The week is saved under the row's lock and kept in the history (the solver ran
  // outside any transaction, so the row is read again here).
  const updatedDbRow = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "Timetable" WHERE id = ${timetableId} FOR UPDATE`;
    const before = await tx.timetable.findUnique({ where: { id: timetableId } });
    if (!before) throw new NotFoundError("Timetable", timetableId);
    await assertMayEdit(tx, before, user.id);
    const after = await tx.timetable.update({
      where: { id: timetableId },
      // A run that found nothing keeps the week and only notes what happened.
      data: isSuccess
        ? { cells: newCells as any, lastGeneration: genSummary as any, version: { increment: 1 } }
        : { lastGeneration: genSummary as any },
    });
    if (isSuccess) {
      await recordSnaps(tx, { actorId: user.id, area: "timetables", action: "generate", summary: `Generated the week of ${before.name}`, targetId: timetableId },
        snapOf("Timetable", [before]), snapOf("Timetable", [after]));
    }
    return after;
  }, { timeout: 20_000 });

  return {
    timetable: mapDbToTimetable(updatedDbRow),
    run: {
      id: runRow.id,
      status: isSuccess ? "SUCCEEDED" : "FAILED",
      summary: genSummary,
    },
  };
}
