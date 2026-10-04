#!/usr/bin/env node
/**
 * Stands in for the real solver in tests. It places every class in the first
 * free slots of its section (ignoring every rule), so a test can see generation
 * write cells without waiting on OR-Tools.
 *
 *   STUB_SOLVER_MODE=infeasible   answer INFEASIBLE with a diagnostic
 *   STUB_SOLVER_MODE=hang         never answer, to exercise the timeout
 */
import fs from "node:fs";

const mode = process.env.STUB_SOLVER_MODE ?? "ok";
if (mode === "hang") setInterval(() => {}, 1000);
else {
  const input = JSON.parse(fs.readFileSync(0, "utf8"));
  if (mode === "infeasible") {
    process.stdout.write(JSON.stringify({
      outcome: "INFEASIBLE", placements: [], score: null, breakdown: [],
      hardRulesBroken: 1, diagnostics: ["Stub: nothing fits"], seconds: 0.1,
    }));
    process.exit(2);
  }
  const used = new Set((input.locked ?? []).map((l) => `${l.sectionId}|${l.slotId}`));
  const sections = new Map(input.sections.map((s) => [s.id, s]));
  const placements = [];
  for (const c of input.classes) {
    const already = (input.locked ?? []).filter((l) => l.sectionId === c.sectionId && l.subjectId === c.subjectId).length;
    let need = c.periods - already;
    for (const slotId of sections.get(c.sectionId)?.slotIds ?? []) {
      if (need <= 0) break;
      if (used.has(`${c.sectionId}|${slotId}`)) continue;
      used.add(`${c.sectionId}|${slotId}`);
      placements.push({ sectionId: c.sectionId, slotId, subjectId: c.subjectId, teacherId: c.teacherId, roomId: c.roomId ?? "LAB-1" });
      need -= 1;
    }
  }
  process.stdout.write(JSON.stringify({
    outcome: "FEASIBLE", placements, score: 0, breakdown: [], hardRulesBroken: 0, diagnostics: [], seconds: 0.1,
  }));
  process.exit(0);
}
