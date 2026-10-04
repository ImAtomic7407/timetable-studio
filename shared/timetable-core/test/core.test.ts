import { describe, it, expect } from "vitest";
import {
  slotExists, loadCsSchoolConfig, validateCsSchool, evaluate, buildSolverInput,
  applySolverOutput, DEFAULT_RULES, cellKey, applyFixedBlocks, isFixedSlot,
  movableCells, buildVariationInput, variationChanges, RIPPLE_PRICE, withAllRules,
  type Cell, type TimetableConfig,
} from "../src";

const config = loadCsSchoolConfig();
const copy = () => structuredClone(config) as TimetableConfig;
const cell = (subjectId: string, teacherId: string, roomId: string, locked = false): Cell =>
  ({ subjectId, teacherId, roomId, locked, note: "" });

/** Runs the rule engine over some cells, optionally with only the named rules switched on. */
function check(
  cells: Record<string, Cell>,
  cfg: TimetableConfig = config,
  only?: string[],
  weights: Record<string, number> = {}
) {
  const rules = DEFAULT_RULES.filter((r) => !only || only.includes(r.id))
    .map((r) => (r.id in weights ? { ...r, weight: weights[r.id] } : r));
  return evaluate({
    cells,
    sections: cfg.sections,
    subjects: Object.fromEntries(cfg.subjects.map((s) => [s.id, s])),
    teachers: Object.fromEntries(cfg.teachers.map((t) => [t.id, t])),
    batchSubjects: cfg.batchSubjects,
    sharedRoomIds: new Set(cfg.rooms.filter((r) => r.shared).map((r) => r.id)),
    labRoomIds: new Set(cfg.rooms.filter((r) => r.kind === "lab").map((r) => r.id)),
    rules: Object.fromEntries(rules.map((r) => [r.id, r])),
    grid: cfg.grid,
  });
}

describe("slotExists", () => {
  it("gives year 1 five periods Monday to Friday and four on Saturday", () => {
    for (const day of config.grid.days) {
      const saturday = day === "Saturday";
      expect(slotExists(config.grid, 1, day, 4)).toBe(true);
      expect(slotExists(config.grid, 1, day, 5)).toBe(!saturday);
      expect(slotExists(config.grid, 1, day, 6)).toBe(false);
    }
  });

  it("gives years 2 and 3 six periods Monday to Friday and four on Saturday", () => {
    for (const year of [2, 3]) {
      for (const day of config.grid.days) {
        const saturday = day === "Saturday";
        expect(slotExists(config.grid, year, day, 4)).toBe(true);
        expect(slotExists(config.grid, year, day, 5)).toBe(!saturday);
        expect(slotExists(config.grid, year, day, 6)).toBe(!saturday);
      }
    }
  });

  it("ends Saturday when the Activity period does, for everyone", () => {
    expect(config.grid.lastPeriodByDay.Saturday).toBe(4);
  });
});

describe("School of Computer Science data", () => {
  it("holds only BCA classes", () => {
    expect(new Set(config.sections.map((s) => s.program))).toEqual(new Set(["BCA"]));
    expect(config.sections).toHaveLength(11);
  });

  it("reproduces every CS teacher's weekly load", () => {
    const result = validateCsSchool(config);
    expect(result.errors).toEqual([]);
    expect(result.teacherLoads).toEqual({
      "dr-mohan": 14, "dr-ravi": 19, "dr-sunita": 15, "dr-pranav-v": 5, "dr-pradeep": 17,
      "ms-vidya": 15, "mr-samar": 19, "ms-siya": 16, "ms-sara": 19, "ms-anaya": 22,
      "mr-rohan": 13, "mr-aarav": 20, "fr-joseph": 5, "new-teacher-01": 16,
    });
    expect(result.labDemand).toBe(77);
  });

  it("fails the load check on a doctored copy", () => {
    const doctored = copy();
    doctored.batchSubjects[0].weeklyCount += 5;
    expect(validateCsSchool(doctored).valid).toBe(false);
  });
});

describe("evaluate()", () => {
  it("lets a teacher from another department be in two classes at once, but not a CS teacher", () => {
    // Same subject and teacher in two sections is a combined class, which is allowed,
    // so the CS control below uses two different subjects.
    const pool = check({
      [cellKey("BCA-1-A", "Monday", 1)]: cell("FE", "pool-english", "R-401"),
      [cellKey("BCA-1-B", "Monday", 1)]: cell("FE", "pool-english", "R-402"),
    }, config, ["teacher-clash"]);
    expect(pool).toHaveLength(0);

    const cs = check({
      [cellKey("BCA-1-A", "Monday", 1)]: cell("PSTC", "dr-mohan", "R-401"),
      [cellKey("BCA-2-A", "Monday", 1)]: cell("PY", "dr-mohan", "R-405"),
    }, config, ["teacher-clash"]);
    expect(cs).toHaveLength(1);
  });

  it("counts a subject that keeps turning up at the same hour all week", () => {
    const rut: Record<string, Cell> = {};
    for (const day of ["Monday", "Tuesday", "Wednesday"] as const) {
      rut[cellKey("BCA-1-A", day, 2)] = cell("PSTC", "dr-mohan", "R-401");
    }
    const found = check(rut, config, ["spread-across-periods"]);
    expect(found).toHaveLength(1);
    // The first meeting at that hour is fine; the two after it are the rut.
    expect(found[0].cellKeys).toEqual([
      cellKey("BCA-1-A", "Tuesday", 2), cellKey("BCA-1-A", "Wednesday", 2),
    ]);

    // Spread over three different hours, nothing counts against it.
    const spread: Record<string, Cell> = {
      [cellKey("BCA-1-A", "Monday", 2)]: cell("PSTC", "dr-mohan", "R-401"),
      [cellKey("BCA-1-A", "Tuesday", 4)]: cell("PSTC", "dr-mohan", "R-401"),
      [cellKey("BCA-1-A", "Wednesday", 1)]: cell("PSTC", "dr-mohan", "R-401"),
    };
    expect(check(spread, config, ["spread-across-periods"])).toHaveLength(0);
  });

  it("never counts a period outside a class's day as free", () => {
    const gapRules = ["no-first-period-free", "no-double-free", "free-period-placement"];
    const fullYear1Day: Record<string, Cell> = {};
    for (const p of [1, 2, 3, 4, 5]) fullYear1Day[cellKey("BCA-1-A", "Monday", p)] = cell("PSTC", "dr-mohan", "R-401");
    expect(check(fullYear1Day, config, gapRules)).toHaveLength(0);

    // Control: in year 2 period 6 exists, so leaving 2–5 empty before it is a real gap.
    const year2 = check({
      [cellKey("BCA-2-A", "Monday", 1)]: cell("RDBMS", "mr-rohan", "R-405"),
      [cellKey("BCA-2-A", "Monday", 6)]: cell("DAA", "dr-pradeep", "R-405"),
    }, config, ["no-double-free"]);
    expect(year2.length).toBeGreaterThan(0);
  });

  it("flags a teacher's day that bunches classes and free periods, not one that mixes them", () => {
    const t = (periods: number[]) => Object.fromEntries(periods.map((p) =>
      [cellKey("BCA-2-A", "Monday", p), cell("RDBMS", "mr-rohan", "R-405")]));
    // three classes, then three free periods: both runs count
    expect(check(t([1, 2, 3]), config, ["teacher-mixed-day"])).toHaveLength(2);
    // class, free, class, free, class, free: nothing to count
    expect(check(t([1, 3, 5]), config, ["teacher-mixed-day"])).toHaveLength(0);
    // a day off is not a run of free periods
    expect(check(t([]), config, ["teacher-mixed-day"])).toHaveLength(0);
  });

  it("gives a timetable made before a rule existed that rule, keeping its own weights", () => {
    const old = DEFAULT_RULES.filter((r) => r.id !== "teacher-mixed-day").map((r) =>
      r.id === "teacher-breaks" ? { ...r, weight: 70 } : r);
    const rules = withAllRules(old);
    expect(rules.find((r) => r.id === "teacher-mixed-day")?.weight).toBe(40);
    expect(rules.find((r) => r.id === "teacher-breaks")?.weight).toBe(70);
    expect(rules).toHaveLength(DEFAULT_RULES.length);
  });

  it("flags a class placed in a period its batch avoids, and only there", () => {
    const cfg = copy();
    const row = cfg.batchSubjects.find((b) => b.sectionId === "BCA-1-A" && b.subjectId === "PSTC")!;
    row.avoidPeriods = [1];
    expect(check({ [cellKey("BCA-1-A", "Monday", 1)]: cell("PSTC", "dr-mohan", "R-401") }, cfg, ["preferred-periods"]))
      .toHaveLength(1);
    expect(check({ [cellKey("BCA-1-A", "Monday", 2)]: cell("PSTC", "dr-mohan", "R-401") }, cfg, ["preferred-periods"]))
      .toHaveLength(0);
  });

  it("flags a teacher whose busiest day outweighs the lightest by more than the spread", () => {
    const lopsided = check({
      [cellKey("BCA-1-A", "Monday", 1)]: cell("PSTC", "dr-mohan", "R-401"),
      [cellKey("BCA-1-B", "Monday", 2)]: cell("PSTC", "dr-mohan", "R-402"),
      [cellKey("BCA-1-C", "Monday", 3)]: cell("PSTC", "dr-mohan", "R-403"),
      [cellKey("BCA-1-D", "Monday", 4)]: cell("PSTC", "dr-mohan", "R-404"),
      [cellKey("BCA-1-A", "Tuesday", 1)]: cell("PSTC", "dr-mohan", "R-401"),
    }, config, ["teacher-day-balance"]);
    expect(lopsided).toHaveLength(1);

    const even = check({
      [cellKey("BCA-1-A", "Monday", 1)]: cell("PSTC", "dr-mohan", "R-401"),
      [cellKey("BCA-1-B", "Monday", 2)]: cell("PSTC", "dr-mohan", "R-402"),
      [cellKey("BCA-1-A", "Tuesday", 1)]: cell("PSTC", "dr-mohan", "R-401"),
      [cellKey("BCA-1-B", "Tuesday", 2)]: cell("PSTC", "dr-mohan", "R-402"),
    }, config, ["teacher-day-balance"]);
    expect(even).toHaveLength(0);
  });

  it("compares free periods only between classes of the same year", () => {
    const cells: Record<string, Cell> = {};
    for (const day of ["Monday", "Tuesday"] as const)
      for (const p of [1, 2, 3, 4, 5]) cells[cellKey("BCA-1-A", day, p)] = cell("PSTC", "dr-mohan", "R-401");
    const flagged = check(cells, config, ["free-period-fairness"]);
    const oneA = config.sections.find((s) => s.id === "BCA-1-A")!.name;
    expect(flagged.map((v) => v.message.startsWith(oneA))).toEqual([true]);
  });
});

describe("the college's fixed blocks", () => {
  it("puts Foundation & Mentoring and Activity into an untouched week", () => {
    const cells = applyFixedBlocks(config, {});
    expect(Object.keys(cells)).toHaveLength(8);

    const fm = cells[cellKey("BCA-1-A", "Saturday", 3)];
    expect(fm).toMatchObject({ subjectId: "FM", locked: true });
    expect(fm.teacherId).toBeTruthy();

    const act = cells[cellKey("BCA-1-A", "Saturday", 4)];
    expect(act).toMatchObject({ subjectId: "ACT", teacherId: null, roomId: "HALL-1", locked: true });
  });

  it("puts them back over a week that has drifted", () => {
    const drifted = { [cellKey("BCA-1-A", "Saturday", 3)]: cell("OS", "dr-ravi", "R-401") };
    expect(applyFixedBlocks(config, drifted)[cellKey("BCA-1-A", "Saturday", 3)].subjectId).toBe("FM");
  });

  it("knows which slots the college decided, and leaves the rest alone", () => {
    expect(isFixedSlot(config, "BCA-1-A", "Saturday", 3)).toBe(true);
    expect(isFixedSlot(config, "BCA-1-A", "Saturday", 4)).toBe(true);
    expect(isFixedSlot(config, "BCA-1-A", "Monday", 3)).toBe(false);
    // Second and third year sit no Foundation & Mentoring or Activity.
    expect(isFixedSlot(config, "BCA-2-A", "Saturday", 3)).toBe(false);
  });
});

describe("trying a different arrangement", () => {
  /** A week where every first-year class has something in every period. */
  const week = () => {
    const cells: Record<string, Cell> = {};
    for (const day of config.grid.days) {
      for (const p of config.grid.periods) {
        for (const s of config.sections) {
          if (!slotExists(config.grid, s.year, day, p.n)) continue;
          cells[cellKey(s.id, day, p.n)] = cell("OS", "dr-ravi", "R-401");
        }
      }
    }
    return applyFixedBlocks(config, cells);
  };

  it("moves nothing unless something was chosen", () => {
    expect(movableCells(config, week(), { scope: {} }).size).toBe(0);
  });

  it("frees only the chosen class, and never a fixed or pinned period", () => {
    const cells = week();
    cells[cellKey("BCA-2-A", "Monday", 1)] = cell("OS", "dr-ravi", "R-401", true);
    const movable = movableCells(config, cells, { scope: { sectionIds: ["BCA-2-A"] } });

    expect([...movable].every((k) => k.startsWith("BCA-2-A|"))).toBe(true);
    expect(movable.has(cellKey("BCA-2-A", "Monday", 1))).toBe(false);
    // 34 periods in a second-year week, less the one pinned by hand.
    expect(movable.size).toBe(33);
  });

  it("frees one subject wherever it sits when a subject is chosen", () => {
    const cells = week();
    cells[cellKey("BCA-2-A", "Tuesday", 2)] = cell("RDBMS", "dr-sunita", "R-401");
    const movable = movableCells(config, cells, { scope: { subjectIds: ["RDBMS"] } });
    expect([...movable]).toEqual([cellKey("BCA-2-A", "Tuesday", 2)]);
  });

  it("prices the rest of the week rather than nailing it down, and puts the ask on top", () => {
    const cells = week();
    const { input, movableKeys } = buildVariationInput(config, cells, {
      scope: { sectionIds: ["BCA-2-A"] },
      keepClear: [{ sectionId: "BCA-2-A", day: "Monday", period: 1 }],
    });

    // The chosen class is never pinned, and neither is the rest of the week:
    // outside periods are asked to stay at a much higher price instead, so the
    // generator may shift one when there is no other way to answer the ask.
    expect(input.locked.some((l) => l.sectionId === "BCA-2-A")).toBe(false);
    const outside = input.keepIfPossible!.filter((k) => k.weight === RIPPLE_PRICE.few);
    expect(outside.length).toBeGreaterThan(0);
    expect(outside.every((k) => k.sectionId !== "BCA-2-A")).toBe(true);
    expect(RIPPLE_PRICE.few).toBeGreaterThan(input.keepWeight!);

    // Asked not to move anything else, it goes back to pinning them outright.
    const strict = buildVariationInput(config, cells, {
      scope: { sectionIds: ["BCA-2-A"] }, ripple: "none",
    });
    expect(strict.input.locked.length).toBe(Object.keys(cells).length - strict.movableKeys.length);

    const mondayP1 = input.slots.find((s) => s.day === "Monday" && s.period === 1)!.i;
    expect(input.banned).toEqual([
      { sectionId: "BCA-2-A", slotId: mondayP1, subjectId: null },
    ]);
    // The period asked to be cleared is not also asked to stay.
    expect(input.keepIfPossible!.some((k) => k.sectionId === "BCA-2-A" && k.slotId === mondayP1)).toBe(false);
    const chosen = input.keepIfPossible!.filter((k) => k.weight === undefined);
    expect(chosen.length).toBe(movableKeys.length - 1);
  });

  it("reports only what actually moved", () => {
    const before = { [cellKey("BCA-2-A", "Monday", 1)]: cell("OS", "dr-ravi", "R-401") };
    const after = {
      [cellKey("BCA-2-A", "Monday", 1)]: cell("RDBMS", "dr-sunita", "R-401"),
      [cellKey("BCA-2-A", "Monday", 2)]: cell("OS", "dr-ravi", "R-401"),
    };
    expect(variationChanges(before, before)).toEqual([]);
    expect(variationChanges(before, after).map((c) => c.key)).toEqual([
      cellKey("BCA-2-A", "Monday", 1), cellKey("BCA-2-A", "Monday", 2),
    ]);
  });
});

describe("solver adapters", () => {
  it("builds one class per batch row with its weekly periods, over existing slots only", () => {
    const input = buildSolverInput(config, {}, { timeLimitSeconds: 30 });
    expect(input.classes).toHaveLength(config.batchSubjects.filter((b) => b.weeklyCount > 0).length);
    for (const c of input.classes) {
      const row = config.batchSubjects.find((b) => b.sectionId === c.sectionId && b.subjectId === c.subjectId)!;
      expect(c.periods).toBe(row.weeklyCount);
    }
    expect(input.sections.find((s) => s.id === "BCA-1-A")!.slotIds).toHaveLength(29);
    expect(input.sections.find((s) => s.id === "BCA-2-A")!.slotIds).toHaveLength(34);
    expect(input.timeLimitSeconds).toBe(30);
  });

  it("passes locked slots through and ignores unlocked ones", () => {
    const input = buildSolverInput(config, {
      [cellKey("BCA-1-A", "Monday", 1)]: cell("PSTC", "dr-mohan", "R-401", true),
      [cellKey("BCA-1-A", "Monday", 2)]: cell("OS", "dr-ravi", "R-401"),
    });
    // The college's own Saturday blocks are locked before anything else, so the
    // hand-locked Monday cell joins them rather than standing alone.
    expect(input.locked).toContainEqual(
      expect.objectContaining({ sectionId: "BCA-1-A", slotId: 0, subjectId: "PSTC" }),
    );
    expect(input.locked.filter((l) => l.sectionId === "BCA-1-A")).toHaveLength(3);
    expect(input.locked.some((l) => l.subjectId === "OS")).toBe(false);
  });

  it("locks Foundation & Mentoring and Activity into Saturday for every first-semester class", () => {
    const input = buildSolverInput(config, {});
    const saturdayP3 = input.slots.find((s) => s.day === "Saturday" && s.period === 3)!.i;
    const saturdayP4 = input.slots.find((s) => s.day === "Saturday" && s.period === 4)!.i;

    for (const sectionId of ["BCA-1-A", "BCA-1-B", "BCA-1-C", "BCA-1-D"]) {
      const fm = input.locked.find((l) => l.sectionId === sectionId && l.subjectId === "FM")!;
      expect(fm.slotId).toBe(saturdayP3);
      expect(fm.teacherId).toBeTruthy();

      const act = input.locked.find((l) => l.sectionId === sectionId && l.subjectId === "ACT")!;
      expect(act.slotId).toBe(saturdayP4);
      // Nobody takes Activity: one hall, the whole first year, no teacher.
      expect(act.teacherId).toBeNull();
      expect(act.roomId).toBe("HALL-1");
    }

    // The hall is shared, so four classes in it at once is not a clash.
    expect(input.rooms.find((r) => r.id === "HALL-1")).toMatchObject({ kind: "hall", shared: true });
  });

  it("applies placements, keeps locked slots and drops placements outside a class's day", () => {
    const locked = cell("OS", "dr-ravi", "R-401", true);
    const cells = applySolverOutput(
      { [cellKey("BCA-1-A", "Tuesday", 1)]: locked, [cellKey("BCA-1-A", "Friday", 1)]: cell("OS", "dr-ravi", "R-401") },
      {
        outcome: "OPTIMAL",
        placements: [
          { sectionId: "BCA-1-A", slotId: 0, subjectId: "PSTC", teacherId: "dr-mohan", roomId: "R-401" },
          { sectionId: "BCA-1-A", slotId: 5, subjectId: "PSTC", teacherId: "dr-mohan", roomId: "R-401" },
        ],
        score: 0, breakdown: [], hardRulesBroken: 0, diagnostics: [], seconds: 1,
      },
      config,
    );
    expect(cells).toEqual({
      [cellKey("BCA-1-A", "Monday", 1)]: cell("PSTC", "dr-mohan", "R-401"),
      [cellKey("BCA-1-A", "Tuesday", 1)]: locked,
    });
  });
});
