import { spawn } from "child_process";
import path from "path";
import { type SolverInputV2, type SolverOutputV2 } from "@core";
import { emit, log } from "../../log/logger.js";

/** The size of a solver job in a few numbers, rather than the whole input. */
function jobSize(input: SolverInputV2) {
  const counts: Record<string, number> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (Array.isArray(v)) counts[k] = v.length;
  }
  return counts;
}

const tail = (text: string, n = 1500) => (text.length > n ? `…${text.slice(-n)}` : text);

export async function runSolverProcess(
  input: SolverInputV2,
  opts?: { command?: string; cwd?: string; timeoutMs?: number }
): Promise<SolverOutputV2> {
  const repoRoot = path.resolve(__dirname, "../../../..");
  const defaultCwd = path.join(repoRoot, "solver");
  const defaultCommand = process.env.SOLVER_COMMAND || `${defaultCwd}/.venv/bin/python -m solver.v2`;
  const cwd = opts?.cwd || defaultCwd;
  const timeoutMs = opts?.timeoutMs || Number(process.env.SOLVER_TIMEOUT_MS) || 120000;
  const command = opts?.command || defaultCommand;

  const parts = command.split(" ");
  const execCmd = parts[0];
  const args = parts.slice(1);

  const started = performance.now();
  const secs = () => Math.round((performance.now() - started) / 100) / 10;
  log.info("solver.start", `Timetable builder started (${timeoutMs / 1000} s limit)`, { command, cwd, timeoutMs, size: jobSize(input) });

  return new Promise<SolverOutputV2>((resolve, reject) => {
    let child;
    try {
      child = spawn(execCmd, args, {
        cwd,
        env: { ...process.env },
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (err) {
      log.error("solver.spawn_failed", `The solver could not be started: ${command}`, err);
      return reject(new Error(`Failed to spawn solver process: ${err}`));
    }
    log.debug("solver.spawned", `Timetable builder process ${child.pid} running`, { pid: child.pid });

    /** Every way a run ends is logged once, with what the solver said on stderr. */
    const finished = (out: SolverOutputV2, code: number | null) => {
      const failed = out.outcome === "ERROR" || out.outcome === "INFEASIBLE";
      emit({
        lvl: out.outcome === "ERROR" ? "error" : failed ? "warn" : "info",
        ev: "solver.end",
        msg: `Timetable builder finished: ${out.outcome} in ${secs()} s, ${out.placements?.length ?? 0} classes placed`,
        ms: Math.round(performance.now() - started),
        data: {
          outcome: out.outcome, exitCode: code, placements: out.placements?.length ?? 0, score: out.score,
          hardRulesBroken: out.hardRulesBroken, solverSeconds: out.seconds,
          diagnostics: out.diagnostics?.slice(0, 5).map((d) => tail(String(d), 600)),
          stderr: stderrData ? tail(stderrData) : undefined,
        },
      });
      resolve(out);
    };

    let stdoutData = "";
    let stderrData = "";
    let killed = false;

    const timer = setTimeout(() => {
      killed = true;
      child.kill("SIGTERM");
      // A process that ignores SIGTERM is not left running.
      setTimeout(() => { if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL"); }, 3000).unref();
      emit({
        lvl: "error", ev: "solver.timeout", ms: timeoutMs,
        msg: `Timetable builder stopped: no answer within ${timeoutMs / 1000} s`,
        data: { pid: child.pid, stderr: stderrData ? tail(stderrData) : undefined },
      });
      reject(new Error(`Solver process timed out after ${timeoutMs} ms`));
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      stdoutData += chunk.toString();
    });

    child.stderr.on("data", (chunk) => {
      stderrData += chunk.toString();
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      if (killed) return;
      log.error("solver.process_error", `The solver process failed: ${err.message}`, err, { command });
      reject(err);
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      if (killed) return;

      if (!stdoutData.trim()) {
        return finished({
          outcome: "ERROR",
          placements: [],
          score: null,
          breakdown: [],
          hardRulesBroken: 1,
          diagnostics: [stderrData || `Solver process exited with code ${code} and empty stdout`],
          seconds: 0,
        }, code);
      }

      try {
        const parsed = JSON.parse(stdoutData) as SolverOutputV2;
        finished(parsed, code);
      } catch (err) {
        finished({
          outcome: "ERROR",
          placements: [],
          score: null,
          breakdown: [],
          hardRulesBroken: 1,
          diagnostics: [`Failed to parse solver JSON output: ${err}`, stdoutData],
          seconds: 0,
        }, code);
      }
    });

    // Write input JSON to stdin
    child.stdin.write(JSON.stringify(input));
    child.stdin.end();
  });
}
