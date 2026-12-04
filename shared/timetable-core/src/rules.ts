import {
  cellKey, parseCellKey, slotExists,
} from "./grid";
import {
  severityOf,
  type BatchSubject, type Cell, type CellKey, type Day, type Rule, type Section,
  type Subject, type Teacher, type Violation, type GridConfig,
} from "./types";

export const DEFAULT_RULES: Rule[] = [
  // ---- walls: refused outright, whatever it costs elsewhere ----
  {
    id: "teacher-clash",
    special: true,
    name: "One teacher cannot be in two classes at once",
    weight: 100,
    params: {},
    note: "",
    description: "One teacher, one class, one period. Two classes sitting together for the same subject with the same teacher count as one class, not a clash.",
  },
  {
    id: "room-clash",
    special: true,
    name: "One room cannot hold two classes at once",
    weight: 100,
    params: {},
    note: "",
    description: "A room takes one class at a time. Rooms marked shared, such as the college hall, and classes sitting together are allowed to overlap.",
  },
  {
    id: "teacher-unavailable",
    name: "Never give a teacher a class at a time they are not free",
    weight: 100,
    params: {},
    note: "",
    description: "Every teacher lists the times they cannot teach. Nothing is put in those times.",
  },
  {
    id: "required-classes",
    name: "Every subject gets exactly the number of periods it is owed",
    weight: 100,
    params: {},
    note: "",
    description: "If a class's plan says a subject runs seven times a week, it must appear seven times — no more, no fewer.",
  },

  // ---- held perfectly in the real timetable, so trusted ----
  {
    id: "teacher-assigned",
    name: "Every class must name its teacher",
    weight: 95,
    params: {},
    note: "",
    description: "A period that has a subject but no teacher is not finished.",
  },
  {
    id: "room-assigned",
    name: "Every class must name its room",
    weight: 95,
    params: {},
    note: "",
    description: "A period that has a subject but no room is not finished.",
  },
  {
    id: "lab-in-lab",
    name: "Lab classes must be held in a lab room",
    weight: 90,
    params: {},
    note: "",
    description: "A subject marked as a lab goes in a room marked as a lab, never an ordinary classroom.",
  },
  {
    id: "teacher-daily-load",
    name: "No teacher teaches more than this many periods in one day",
    weight: 90,
    params: { max: 4 },
    note: "",
    description: "Set the daily limit below. A teacher who has their own, lower limit keeps theirs.",
  },

  // ---- nearly always held ----
  {
    id: "teacher-weekly-load",
    name: "No teacher teaches more than this many periods in a week",
    weight: 85,
    params: { max: 24 },
    note: "",
    description: "Set the weekly limit below. A teacher who has their own, lower limit keeps theirs.",
  },
  {
    id: "subject-once-a-day",
    name: "A class meets the same subject only once a day",
    weight: 85,
    params: {},
    note: "",
    description: "The same subject is not put twice in one class's day. Foundation & Mentoring and Activity do not count.",
  },
  {
    id: "no-first-period-free",
    name: "No class starts the day with a free period",
    weight: 80,
    params: {},
    note: "",
    description: "Students travel in for first period, so first period should hold a class.",
  },
  {
    id: "no-double-free",
    name: "No class gets two free periods in a row",
    weight: 75,
    params: {},
    note: "",
    description: "One free period is a break. Two in a row leaves half a morning empty.",
  },

  // ---- soft Term competition ----
  {
    id: "teacher-load-fairness",
    name: "Share the teaching evenly between teachers",
    weight: 65,
    params: { spread: 5 },
    note: "",
    description: "No teacher should carry more periods than the average by more than the number below.",
  },
  {
    id: "free-period-fairness",
    name: "Share free periods evenly between classes",
    weight: 60,
    params: { spread: 3 },
    note: "",
    description: "Classes in the same year should get about the same number of free periods — within the number below.",
  },
  {
    id: "free-period-placement",
    name: "Put free periods next to lunch or at the end of the day",
    weight: 55,
    params: { lunchAfter: 3 },
    note: "",
    description: "A gap beside lunch makes the break longer. Anywhere else, a free period belongs at the end of the day.",
  },
  {
    id: "teacher-breaks",
    name: "Give a teacher a break before too many periods back to back",
    weight: 35,
    params: { max: 3 },
    note: "",
    description: "A teacher should not teach more periods in an unbroken run than the number below.",
  },
  {
    id: "teacher-mixed-day",
    name: "Mix a teacher's classes and free periods through the day",
    weight: 40,
    params: { max: 2 },
    note: "",
    description: "On a day a teacher comes in, their classes and free periods should take turns, not bunch up as three classes in a row and then three free periods. This counts against every run of classes, or of free periods, longer than the number below.",
  },

  // ---- new rules ----
  {
    id: "preferred-periods",
    name: "Keep each class in the periods its plan asks for",
    weight: 40,
    params: {},
    note: "",
    description: "A class's plan can name the periods it wants a subject in, and the periods to keep it out of. This counts against a timetable that ignores either.",
  },
  {
    id: "teacher-day-balance",
    name: "Spread a teacher's periods across the week",
    weight: 45,
    params: { spread: 2 },
    note: "",
    description: "This counts against the difference between a teacher's busiest and quietest day, once it is bigger than the number below.",
  },
  {
    id: "spread-across-periods",
    name: "Move a subject around the day instead of leaving it at one hour",
    weight: 30,
    params: {},
    note: "",
    description: "A class should not meet the same subject at the same period every time. This counts against every meeting that reuses a period of the day the subject has already used that week. A lab that runs as a double uses two periods, and running it at the same hours again counts.",
  },
];

/** A timetable made before a rule existed gets that rule at its starting weight; its own rules stay as they are. */
export function withAllRules(rules: Rule[]): Rule[] {
  const have = new Set(rules.map((r) => r.id));
  return [...rules, ...DEFAULT_RULES.filter((r) => !have.has(r.id)).map((r) => ({ ...r, params: { ...r.params } }))];
}

export type EvaluationContext = {
  cells: Record<CellKey, Cell>;
  sections: Section[];
  subjects: Record<string, Subject>;
  teachers: Record<string, Teacher>;
  batchSubjects: BatchSubject[];
  sharedRoomIds: Set<string>;
  labRoomIds: Set<string>;
  rules: Record<string, Rule>;
  grid?: GridConfig;
};

/** A class's name, for a message that only has its id to hand. */
const sectionName2 = (c: EvaluationContext, sectionId: string): string =>
  c.sections.find((s) => s.id === sectionId)?.name ?? sectionId;

const at = (c: EvaluationContext, sectionId: string, day: Day, period: number): Cell | undefined =>
  c.cells[cellKey(sectionId, day, period)];

const on = (c: EvaluationContext, id: string) => (c.rules[id]?.weight ?? 0) > 0;
const wt = (c: EvaluationContext, id: string) => c.rules[id]?.weight ?? 0;
const name = (c: EvaluationContext, id: string) => c.rules[id]?.name ?? id;
const param = (c: EvaluationContext, id: string, k: string, dflt: number) =>
  c.rules[id]?.params?.[k] ?? dflt;

/** The periods that run on a day for at least one class — a teacher's possible day. */
const periodsOfDay = (c: EvaluationContext, day: Day, taught: Map<number, CellKey>): number[] => {
  const g = c.grid;
  if (!g) return Array.from({ length: Math.max(6, ...taught.keys()) }, (_, i) => i + 1);
  return g.periods.map((p) => p.n).filter((n) => c.sections.some((s) => slotExists(g, s.year, day, n)));
};

/** Marked special; a rule saved before the mark existed takes its default. */
export const ruleIsSpecial = (rule: Pick<Rule, "id" | "special">): boolean =>
  rule.special ?? DEFAULT_RULES.find((r) => r.id === rule.id)?.special ?? false;
const isSpecial = (c: EvaluationContext, id: string) => ruleIsSpecial(c.rules[id] ?? { id });

const push = (out: Violation[], c: EvaluationContext, ruleId: string, message: string, keys: CellKey[]) =>
  out.push({
    ruleId,
    ruleName: name(c, ruleId),
    weight: wt(c, ruleId),
    severity: severityOf(wt(c, ruleId)),
    message,
    cellKeys: keys,
    ...(isSpecial(c, ruleId) ? { special: true } : {}),
  });

const sameClass = (a: Cell, b: Cell) =>
  a.subjectId === b.subjectId && a.teacherId === b.teacherId;

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export function evaluate(c: EvaluationContext): Violation[] {
  const out: Violation[] = [];
  const grid = c.grid;

  // --- per section, per day: shape of the day
  for (const s of c.sections) {
    const days = grid?.days ?? ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

    for (const day of days) {
      // Find periods that exist for this section & day
      const periods = (grid?.periods ?? [{ n: 1 }, { n: 2 }, { n: 3 }, { n: 4 }, { n: 5 }, { n: 6 }]).map((p) => p.n);
      const validPeriods = grid ? periods.filter((p) => slotExists(grid, s.year, day, p)) : periods;

      if (validPeriods.length === 0) continue;

      const seq = validPeriods.map((p) => ({ period: p, cell: at(c, s.id, day, p) }));
      const busy = seq.map((x) => !!x.cell?.subjectId);
      const lastBusyIdx = busy.lastIndexOf(true);

      if (lastBusyIdx < 0) continue;

      if (on(c, "no-first-period-free") && !busy[0]) {
        push(
          out,
          c,
          "no-first-period-free",
          `${s.name} · ${day}: period 1 is free, so the day starts with nothing`,
          [cellKey(s.id, day, validPeriods[0])]
        );
      }

      if (on(c, "free-period-placement")) {
        const lunchAfter = param(c, "free-period-placement", "lunchAfter", 3);
        for (let i = 0; i < lastBusyIdx; i++) {
          const period = validPeriods[i];
          if (busy[i]) continue;
          if (period === lunchAfter || period === lunchAfter + 1) continue;
          push(
            out,
            c,
            "free-period-placement",
            `${s.name} · ${day}: free period ${period} sits in the middle of the day, not beside lunch or at the end`,
            [cellKey(s.id, day, period)]
          );
        }
      }

      if (on(c, "no-double-free")) {
        for (let i = 0; i + 1 < busy.length; i++) {
          if (!busy[i] && !busy[i + 1] && i < lastBusyIdx) {
            push(
              out,
              c,
              "no-double-free",
              `${s.name} · ${day}: periods ${validPeriods[i]} and ${validPeriods[i + 1]} are both free, one after the other`,
              [cellKey(s.id, day, validPeriods[i]), cellKey(s.id, day, validPeriods[i + 1])]
            );
          }
        }
      }

      if (on(c, "subject-once-a-day")) {
        const bySubject = new Map<string, CellKey[]>();
        seq.forEach(({ period, cell }) => {
          const sub = cell?.subjectId;
          if (!sub) return;
          if (c.subjects[sub]?.kind === "fixed") return;
          bySubject.set(sub, [...(bySubject.get(sub) ?? []), cellKey(s.id, day, period)]);
        });
        for (const [sub, keys] of bySubject) {
          if (keys.length > 1) {
            push(
              out,
              c,
              "subject-once-a-day",
              `${s.name} · ${day}: ${c.subjects[sub]?.name ?? sub} is taught ${keys.length} times in one day`,
              keys
            );
          }
        }
      }
    }

    // --- per section, the whole week: does a subject sit at the same hour?
    if (on(c, "spread-across-periods")) {
      const allPeriods = (grid?.periods ?? [{ n: 1 }, { n: 2 }, { n: 3 }, { n: 4 }, { n: 5 }, { n: 6 }]).map((p) => p.n);
      const timesBySubject = new Map<string, Map<number, CellKey[]>>();

      for (const day of days) {
        for (const p of allPeriods) {
          if (grid && !slotExists(grid, s.year, day, p)) continue;
          const cell = at(c, s.id, day, p);
          const sub = cell?.subjectId;
          if (!sub || c.subjects[sub]?.kind === "fixed") continue;
          const byPeriod = timesBySubject.get(sub) ?? new Map<number, CellKey[]>();
          byPeriod.set(p, [...(byPeriod.get(p) ?? []), cellKey(s.id, day, p)]);
          timesBySubject.set(sub, byPeriod);
        }
      }

      for (const [sub, byPeriod] of timesBySubject) {
        for (const [period, keys] of byPeriod) {
          if (keys.length <= 1) continue;
          // The first meeting at this hour is fine; every one after it is the
          // subject settling into a rut.
          push(
            out,
            c,
            "spread-across-periods",
            `${s.name}: ${c.subjects[sub]?.name ?? sub} is taught at period ${period} on ${keys.length} days of the week`,
            keys.slice(1)
          );
        }
      }
    }
  }

  // --- per slot: clashes
  const days = grid?.days ?? ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const periods = (grid?.periods ?? [{ n: 1 }, { n: 2 }, { n: 3 }, { n: 4 }, { n: 5 }, { n: 6 }]).map((p) => p.n);

  for (const day of days) {
    for (const p of periods) {
      const byTeacher = new Map<string, CellKey[]>();
      const byRoom = new Map<string, CellKey[]>();

      for (const s of c.sections) {
        if (grid && !slotExists(grid, s.year, day, p)) continue;
        const k = cellKey(s.id, day, p);
        const cell = c.cells[k];
        if (!cell?.subjectId) continue;
        if (cell.teacherId) {
          byTeacher.set(cell.teacherId, [...(byTeacher.get(cell.teacherId) ?? []), k]);
        }
        if (cell.roomId) {
          byRoom.set(cell.roomId, [...(byRoom.get(cell.roomId) ?? []), k]);
        }
      }

      if (on(c, "teacher-clash")) {
        for (const [tid, keys] of byTeacher) {
          if (keys.length < 2) continue;
          const teacher = c.teachers[tid];
          if (teacher?.pool) continue; // Pool teachers exempt from teacher-clash

          const first = c.cells[keys[0]];
          if (keys.every((k) => sameClass(c.cells[k], first))) continue; // combined class

          push(
            out,
            c,
            "teacher-clash",
            `${teacher?.name ?? tid} is in ${keys.length} classes at once on ${day}, period ${p}`,
            keys
          );
        }
      }

      if (on(c, "room-clash")) {
        for (const [rid, keys] of byRoom) {
          if (keys.length < 2 || c.sharedRoomIds.has(rid)) continue;
          const first = c.cells[keys[0]];
          if (keys.every((k) => sameClass(c.cells[k], first))) continue;
          push(out, c, "room-clash", `${keys.length} classes are in the same room on ${day}, period ${p}`, keys);
        }
      }
    }
  }

  // --- per teacher: load and availability
  const teacherSlots = new Map<string, Map<Day, Map<number, CellKey>>>();
  for (const [k, cell] of Object.entries(c.cells)) {
    if (!cell.subjectId || !cell.teacherId) continue;
    const { day, period } = parseCellKey(k);
    const daysMap = teacherSlots.get(cell.teacherId) ?? new Map();
    const periodsMap = daysMap.get(day) ?? new Map();
    periodsMap.set(period, k);
    daysMap.set(day, periodsMap);
    teacherSlots.set(cell.teacherId, daysMap);
  }

  for (const [tid, daysMap] of teacherSlots) {
    const t = c.teachers[tid];
    if (t?.pool) continue; // Pool teachers exempt from daily load, weekly load, breaks, balance

    for (const [day, periodsMap] of daysMap) {
      const dayCap = t?.maxPerDay ?? param(c, "teacher-daily-load", "max", 4);
      if (on(c, "teacher-daily-load") && periodsMap.size > dayCap) {
        push(
          out,
          c,
          "teacher-daily-load",
          `${t?.name ?? tid} teaches ${periodsMap.size} periods on ${day}, more than the ${dayCap} allowed in a day`,
          [...periodsMap.values()]
        );
      }

      if (on(c, "teacher-breaks")) {
        const cap = param(c, "teacher-breaks", "max", 3);
        let run: CellKey[] = [];
        const sortedPeriods = [...periodsMap.keys()].sort((a, b) => a - b);
        let prevP = -1;

        for (const p of sortedPeriods) {
          const k = periodsMap.get(p)!;
          if (prevP !== -1 && p === prevP + 1) {
            run.push(k);
          } else {
            run = [k];
          }
          prevP = p;

          if (run.length > cap) {
            push(
              out,
              c,
              "teacher-breaks",
              `${t?.name ?? tid} teaches ${run.length} periods back to back on ${day} with no break`,
              [...run]
            );
            break;
          }
        }
      }

      if (on(c, "teacher-mixed-day")) {
        const cap = param(c, "teacher-mixed-day", "max", 2);
        const who = t?.name ?? tid;
        const dayKeys = [...periodsMap.values()];
        let busy = false, len = 0;
        const close = () => {
          if (len <= cap) return;
          push(out, c, "teacher-mixed-day", busy
            ? `${who} teaches ${len} periods in a row on ${day}`
            : `${who} has ${len} free periods in a row on ${day}`, dayKeys);
        };
        for (const p of periodsOfDay(c, day, periodsMap)) {
          const b = periodsMap.has(p);
          if (b === busy && len > 0) { len += 1; continue; }
          close();
          busy = b; len = 1;
        }
        close();
      }

      if (on(c, "teacher-unavailable") && t) {
        for (const [p, k] of periodsMap) {
          if (t.unavailable.some((u) => u.day === day && u.period === p)) {
            push(
              out,
              c,
              "teacher-unavailable",
              `${t.name} is not free on ${day}, period ${p}, but has a class then`,
              [k]
            );
          }
        }
      }
    }

    // teacher-day-balance
    if (on(c, "teacher-day-balance") && daysMap.size > 0) {
      const spreadCap = param(c, "teacher-day-balance", "spread", 2);
      const dayCounts = [...daysMap.values()].map((m) => m.size);
      const maxDay = Math.max(...dayCounts);
      const minDay = Math.min(...dayCounts);
      if (maxDay - minDay > spreadCap) {
        const allKeys: CellKey[] = [];
        for (const pm of daysMap.values()) allKeys.push(...pm.values());
        push(
          out,
          c,
          "teacher-day-balance",
          `${t?.name ?? tid}'s busiest day has ${maxDay - minDay} more periods than their quietest, above the ${spreadCap} allowed`,
          allKeys.slice(0, 40)
        );
      }
    }
  }

  // --- weekly load & fairness
  const weeklyLoad = new Map<string, CellKey[]>();
  for (const [tid, daysMap] of teacherSlots) {
    const keys: CellKey[] = [];
    for (const periodsMap of daysMap.values()) keys.push(...periodsMap.values());
    weeklyLoad.set(tid, keys);
  }

  if (on(c, "teacher-weekly-load")) {
    for (const [tid, keys] of weeklyLoad) {
      const t = c.teachers[tid];
      if (t?.pool) continue; // pool teachers exempt
      const cap = t?.maxPerWeek || param(c, "teacher-weekly-load", "max", 24);
      if (keys.length > cap) {
        push(
          out,
          c,
          "teacher-weekly-load",
          `${t?.name ?? tid} teaches ${keys.length} periods this week, more than the ${cap} allowed`,
          keys.slice(0, 40)
        );
      }
    }
  }

  if (on(c, "teacher-load-fairness")) {
    const nonPoolLoads = [...weeklyLoad.entries()].filter(([tid]) => !c.teachers[tid]?.pool);
    if (nonPoolLoads.length > 1) {
      const spread = param(c, "teacher-load-fairness", "spread", 5);
      const avg = mean(nonPoolLoads.map(([, keys]) => keys.length));
      for (const [tid, keys] of nonPoolLoads) {
        if (keys.length - avg > spread) {
          push(
            out,
            c,
            "teacher-load-fairness",
            `${c.teachers[tid]?.name ?? tid} teaches ${keys.length} periods a week while the average is ${avg.toFixed(1)}`,
            keys.slice(0, 40)
          );
        }
      }
    }
  }

  // --- required-classes & preferred-periods
  if (on(c, "required-classes")) {
    const placed = new Map<string, number>();
    for (const [k, cell] of Object.entries(c.cells)) {
      if (!cell.subjectId) continue;
      const { sectionId } = parseCellKey(k);
      const key = `${sectionId}::${cell.subjectId}`;
      placed.set(key, (placed.get(key) ?? 0) + 1);
    }
    const sectionName = new Map(c.sections.map((s) => [s.id, s.name] as const));
    for (const bs of c.batchSubjects) {
      if (!bs.weeklyCount) continue;
      const key = `${bs.sectionId}::${bs.subjectId}`;
      const got = placed.get(key) ?? 0;
      if (got === bs.weeklyCount) continue;
      const where = Object.keys(c.cells).filter(
        (k) => c.cells[k].subjectId === bs.subjectId && parseCellKey(k).sectionId === bs.sectionId
      );
      push(
        out,
        c,
        "required-classes",
        `${sectionName.get(bs.sectionId) ?? bs.sectionId}: ${c.subjects[bs.subjectId]?.name ?? bs.subjectId} ` +
          `is in the week ${got} times but needs ${bs.weeklyCount}`,
        where
      );
    }
  }

  if (on(c, "preferred-periods")) {
    const bsMap = new Map(c.batchSubjects.map((bs) => [`${bs.sectionId}::${bs.subjectId}`, bs]));
    for (const [k, cell] of Object.entries(c.cells)) {
      if (!cell.subjectId) continue;
      const { sectionId, period } = parseCellKey(k);
      const bs = bsMap.get(`${sectionId}::${cell.subjectId}`);
      if (!bs) continue;

      if (bs.avoidPeriods.includes(period)) {
        push(
          out,
          c,
          "preferred-periods",
          `${sectionName2(c, sectionId)}: ${c.subjects[cell.subjectId]?.name ?? cell.subjectId} is in period ${period}, which its plan asks to keep clear`,
          [k]
        );
      } else if (bs.preferredPeriods.length > 0 && !bs.preferredPeriods.includes(period)) {
        push(
          out,
          c,
          "preferred-periods",
          `${sectionName2(c, sectionId)}: ${c.subjects[cell.subjectId]?.name ?? cell.subjectId} is in period ${period}, but its plan asks for period ${bs.preferredPeriods.join(" or ")}`,
          [k]
        );
      }
    }
  }

  // --- free-period-fairness (scoped per stream and year!)
  if (on(c, "free-period-fairness")) {
    const streamYears = new Map<string, Section[]>();
    for (const s of c.sections) {
      const groupKey = `${s.program}::${s.year}`;
      streamYears.set(groupKey, [...(streamYears.get(groupKey) ?? []), s]);
    }

    const spread = param(c, "free-period-fairness", "spread", 3);

    for (const [, groupSections] of streamYears) {
      if (groupSections.length <= 1) continue;
      const freeCounts = groupSections.map((s) => {
        let n = 0;
        for (const day of days) {
          for (const p of periods) {
            if (grid && !slotExists(grid, s.year, day, p)) continue;
            if (!at(c, s.id, day, p)?.subjectId) n++;
          }
        }
        return [s, n] as const;
      });

      const avg = mean(freeCounts.map(([, n]) => n));
      for (const [s, n] of freeCounts) {
        if (Math.abs(n - avg) > spread) {
          push(
            out,
            c,
            "free-period-fairness",
            `${s.name} has ${n} free periods, ${n > avg ? "far more" : "far fewer"} than the ` +
              `${avg.toFixed(1)} the other year ${s.year} classes get`,
            []
          );
        }
      }
    }
  }

  // --- per cell: completeness
  for (const [k, cell] of Object.entries(c.cells)) {
    if (!cell.subjectId) continue;
    const subject = c.subjects[cell.subjectId];
    if (subject?.kind === "fixed") continue;
    if (on(c, "teacher-assigned") && !cell.teacherId) {
      push(out, c, "teacher-assigned", `No teacher on ${k.replace(/\|/g, " · ")}`, [k]);
    }
    if (on(c, "room-assigned") && !cell.roomId) {
      push(out, c, "room-assigned", `No room on ${k.replace(/\|/g, " · ")}`, [k]);
    }
    if (on(c, "lab-in-lab") && subject?.kind === "lab" && cell.roomId && !c.labRoomIds.has(cell.roomId)) {
      push(out, c, "lab-in-lab", `${subject.name} is not in a lab room`, [k]);
    }
  }

  return out;
}

export function byCell(violations: Violation[]): Map<CellKey, Violation[]> {
  const m = new Map<CellKey, Violation[]>();
  for (const v of violations) {
    for (const k of v.cellKeys) {
      m.set(k, [...(m.get(k) ?? []), v]);
    }
  }
  return m;
}
