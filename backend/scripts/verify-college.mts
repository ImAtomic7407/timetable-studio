/**
 * Builds a timetable for the whole college with the real solver, then checks the
 * result with plain loops that share no code with the solver or the rule engine,
 * and again with the rule engine (evaluate). Run:
 *
 *   npx tsx scripts/verify-college.mts [--seconds 180] [--workers 4] [--seed 0] [--bca-only]
 *
 * Exit code 0 only when the result places every class and breaks nothing.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadCollegeConfig, loadCsSchoolConfig, validateCollege, buildSolverInput, applySolverOutput, applyFixedBlocks,
  fixedCells, evaluate, withAllRules, slotExists, parseCellKey, type TimetableConfig, type Cell,
} from "../../shared/timetable-core/src/index.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name: string, def: number) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? Number(process.argv[i + 1]) : def;
};
const seconds = arg("seconds", 180);
const workers = arg("workers", 4);
const seed = arg("seed", 0);
const bcaOnly = process.argv.includes("--bca-only");

const config: TimetableConfig = bcaOnly ? loadCsSchoolConfig() : loadCollegeConfig();
const problems: string[] = [];
const say = (s: string) => console.log(s);

// 1. the data itself
const data = validateCollege(config);
say(`data: ${config.sections.length} classes, ${config.teachers.filter((t) => !t.pool).length} real teachers, ${config.batchSubjects.reduce((a, b) => a + b.weeklyCount, 0)} periods to place, data errors ${data.errors.length}`);
problems.push(...data.errors);

// 2. run the real solver
const fixed = fixedCells(config);
const input = buildSolverInput(config, fixed, { timeLimitSeconds: seconds, seed, workers });
const t0 = Date.now();
const run = spawnSync(path.join(here, "../../solver/.venv/bin/python"), ["-m", "solver.v2"], {
  cwd: path.join(here, "../../solver"), input: JSON.stringify(input), maxBuffer: 256 * 1024 * 1024, encoding: "utf8",
});
const wall = (Date.now() - t0) / 1000;
// exit 0 = a timetable, 2 = infeasible, 3 = error; the answer is on stdout in every case
if (!run.stdout) {
  console.error(`solver gave no answer: exit ${run.status}, signal ${run.signal}, ${run.error ?? ""}\n${(run.stderr ?? "").slice(-2000)}`);
  process.exit(2);
}
const output = JSON.parse(run.stdout);
say(`solver: ${output.outcome} in ${wall.toFixed(1)} s, objective ${output.score}, solver says hard rules broken ${output.hardRulesBroken}, placed ${output.placements.length}`);
if (output.diagnostics?.length) say(`  diagnostics: ${output.diagnostics.slice(0, 12).join("\n    ")}`);
if (output.outcome !== "OPTIMAL" && output.outcome !== "FEASIBLE") { say("no timetable was produced"); process.exit(1); }

const cells: Record<string, Cell> = applyFixedBlocks(config, applySolverOutput(fixed, output, config));
const entries = Object.entries(cells).map(([k, c]) => ({ ...parseCellKey(k), key: k, c }));

// 3. independent scans (no rule engine)
const teacher = new Map(config.teachers.map((t) => [t.id, t]));
const room = new Map(config.rooms.map((r) => [r.id, r]));
const sec = new Map(config.sections.map((s) => [s.id, s]));
const count = <K,>(m: Map<K, number>, k: K) => m.set(k, (m.get(k) ?? 0) + 1);

const byTeacherSlot = new Map<string, number>(), byRoomSlot = new Map<string, number>(), sectionSlot = new Map<string, number>();
const teacherDay = new Map<string, number>(), teacherWeek = new Map<string, number>(), placed = new Map<string, number>();
for (const e of entries) {
  const { sectionId, day, period, c } = e;
  const s = sec.get(sectionId);
  if (!s) { problems.push(`cell for unknown class ${sectionId}`); continue; }
  if (!slotExists(config.grid, s.year, day, period)) problems.push(`${sectionId} has a class on ${day} period ${period}, after its day ends`);
  count(sectionSlot, `${sectionId}|${day}|${period}`);
  count(placed, `${sectionId}|${c.subjectId}`);
  if (c.teacherId && !teacher.get(c.teacherId)?.pool) {
    count(byTeacherSlot, `${c.teacherId}|${day}|${period}`);
    count(teacherDay, `${c.teacherId}|${day}`);
    count(teacherWeek, c.teacherId);
  }
  if (c.roomId && !room.get(c.roomId)?.shared) count(byRoomSlot, `${c.roomId}|${day}|${period}`);
}
for (const [k, n] of byTeacherSlot) if (n > 1) problems.push(`teacher double-booked: ${k} (${n} classes)`);
for (const [k, n] of byRoomSlot) if (n > 1) problems.push(`room double-booked: ${k} (${n} classes)`);
for (const [k, n] of sectionSlot) if (n > 1) problems.push(`class has two things at once: ${k}`);
for (const [k, n] of teacherDay) { const t = teacher.get(k.split("|")[0])!; if (n > t.maxPerDay) problems.push(`${k}: ${n} periods in a day, limit ${t.maxPerDay}`); }
for (const [k, n] of teacherWeek) { const t = teacher.get(k)!; if (n > t.maxPerWeek) problems.push(`${k}: ${n} periods a week, limit ${t.maxPerWeek}`); }
for (const b of config.batchSubjects) {
  const n = placed.get(`${b.sectionId}|${b.subjectId}`) ?? 0;
  if (n !== b.weeklyCount) problems.push(`${b.sectionId}/${b.subjectId}: placed ${n} of ${b.weeklyCount}`);
  if (b.teacherId && !teacher.get(b.teacherId)?.pool) {
    for (const e of entries) if (e.sectionId === b.sectionId && e.c.subjectId === b.subjectId && e.c.teacherId !== b.teacherId) problems.push(`${b.sectionId}/${b.subjectId}: taught by ${e.c.teacherId}, should be ${b.teacherId}`);
  }
  if (b.roomId && room.get(b.roomId)?.kind === "lab") {
    for (const e of entries) if (e.sectionId === b.sectionId && e.c.subjectId === b.subjectId && e.c.roomId !== b.roomId) problems.push(`${b.sectionId}/${b.subjectId}: in ${e.c.roomId}, pinned to ${b.roomId}`);
  }
  for (const f of b.fixedSlots ?? []) {
    const c = cells[`${b.sectionId}|${f.day}|${f.period}`];
    if (!c || c.subjectId !== b.subjectId) problems.push(`${b.sectionId}/${b.subjectId}: not at its fixed slot ${f.day} ${f.period}`);
  }
}
// A room belongs to the stream whose classes are pinned to it; a room nobody is
// pinned to (BCA's computer labs) belongs to the first stream.
const owner = new Map<string, string>();
for (const r of config.rooms) if (r.kind === "lab" && r.program) owner.set(r.id, r.program);
// a lab pinned by a class of another stream is also a mistake
for (const b of config.batchSubjects) { const o = owner.get(b.roomId ?? ""); if (o && o !== sec.get(b.sectionId)!.program) problems.push(`${b.sectionId}/${b.subjectId}: pinned to ${b.roomId}, which belongs to ${o}`); }
const firstProgram = config.streams[0].name;
const subjectOf = new Map(config.subjects.map((x) => [x.id, x]));
for (const e of entries) {
  const sub = subjectOf.get(e.c.subjectId!);
  const r = e.c.roomId ? room.get(e.c.roomId) : undefined;
  const program = sec.get(e.sectionId)!.program;
  if ((sub?.kind === "lab" || sub?.kind === "theory") && !e.c.roomId) problems.push(`${e.key}: placed without a room`);
  if (sub?.kind === "lab" && r && r.kind !== "lab") problems.push(`${e.key}: a lab class is not in a lab room`);
  if (sub?.kind === "lab" && r && (owner.get(r.id) ?? firstProgram) !== program) problems.push(`${e.key}: ${program} lab class sits in ${r.id}, which belongs to ${owner.get(r.id) ?? firstProgram}`);
  if (sub?.kind === "theory" && r && r.kind === "lab") problems.push(`${e.key}: a theory class sits in a lab`);
  const home = sec.get(e.sectionId)!.homeRoomId;
  if (sub?.kind === "theory" && e.c.roomId && e.c.roomId !== home) problems.push(`${e.key}: theory class in ${e.c.roomId}, not its own room ${home}`);
}
// outside-department stand-ins have no limits, so say how much they carry
const poolLoad = new Map<string, number>();
for (const e of entries) if (e.c.teacherId && teacher.get(e.c.teacherId)?.pool) count(poolLoad, e.c.teacherId);
say(`outside departments carry: ${[...poolLoad].map(([t, n]) => `${t} ${n}`).join(", ")}`);

// 4. the rule engine
const violations = evaluate({
  cells, sections: config.sections,
  subjects: Object.fromEntries(config.subjects.map((s) => [s.id, s])),
  teachers: Object.fromEntries(config.teachers.map((t) => [t.id, t])),
  batchSubjects: config.batchSubjects,
  sharedRoomIds: new Set(config.rooms.filter((r) => r.shared).map((r) => r.id)),
  labRoomIds: new Set(config.rooms.filter((r) => r.kind === "lab").map((r) => r.id)),
  rules: Object.fromEntries(withAllRules(config.rules).map((r) => [r.id, r])),
  grid: config.grid,
});
const hard = violations.filter((v) => v.weight >= 100);
say(`rule engine: ${violations.length} complaints, ${hard.length} of them on never-break rules`);
const soft = new Map<string, number>();
for (const v of violations) soft.set(v.ruleId, (soft.get(v.ruleId) ?? 0) + 1);
say(`  by rule: ${[...soft].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([r, n]) => `${r} ${n}`).join(", ")}`);
for (const v of hard.slice(0, 20)) problems.push(`never-break rule broken: ${v.ruleName}: ${v.message}`);
const perProgram = new Map<string, number>();
for (const v of violations) {
  const first = v.cellKeys[0] ? sec.get(parseCellKey(v.cellKeys[0]).sectionId)?.program : undefined;
  perProgram.set(first ?? "(none)", (perProgram.get(first ?? "(none)") ?? 0) + 1);
}
say(`  complaints per stream: ${[...perProgram].map(([p, n]) => `${p} ${n}`).join(", ")}`);

if (problems.length) { say(`\nPROBLEMS (${problems.length}):`); problems.slice(0, 40).forEach((p) => say("  - " + p)); process.exit(1); }
say("\nALL CHECKS PASSED");
