/**
 * Trying a different arrangement of one corner of the week.
 *
 * Regenerating the whole timetable to move a single period is a heavy way to
 * fix a small annoyance, and it throws away everything else that was already
 * right. A variation asks a narrower question: leave every period alone except
 * the ones I picked, and find another way to fit those.
 *
 * It works by pricing movement rather than forbidding it. The periods the
 * person chose are cheap to move; the rest of the week is dear, so it shifts
 * only where there is no other way to answer the request. That matters: a week
 * held completely still often has no good answer left, and the generator would
 * rather report failure than move one period on Thursday to make Monday work.
 *
 * How dear the rest of the week is, is the person's call — see `ripple`.
 */
import { cellKey, parseCellKey, slotExists } from "./grid";
import { buildSolverInputV2, type SolverInputV2 } from "./solverInput";
import { isFixedSlot } from "./fixedBlocks";
import { type Cell, type CellKey, type Day, type TimetableConfig } from "./types";

/**
 * What the person is willing to see moved. Every filter that is given must
 * match, so a section and a subject together mean "this subject, in this class".
 * Nothing given at all means nothing moves, which is deliberate: a variation
 * always starts from a choice.
 */
export type VariationScope = {
  sectionIds?: string[];
  subjectIds?: string[];
  teacherIds?: string[];
  /** Whole days that may be rearranged. */
  days?: Day[];
  /** Individual periods that may be rearranged, whatever else is chosen. */
  cellKeys?: CellKey[];
};

/** A period the person does not want something in. */
export type KeepClear = {
  sectionId: string;
  day: Day;
  period: number;
  /** Leave out to keep the period empty altogether. */
  subjectId?: string | null;
};

/**
 * How much of the rest of the week may move to make the request work.
 *
 * - `none` — nothing outside the chosen periods moves, at all. The strictest
 *   reading, and the one that can come back with no answer.
 * - `few` — the rest may shift, but every period that moves counts heavily
 *   against the result, so in practice only a handful do. The default.
 * - `open` — the rest may shift freely; the result is judged on the rules,
 *   with staying put only a mild preference.
 */
export type VariationRipple = "none" | "few" | "open";

/** What each setting charges for moving a period outside the chosen ones. */
export const RIPPLE_PRICE: Record<VariationRipple, number> = {
  none: 100,
  few: 95,
  open: 75,
};

export type VariationRequest = {
  scope: VariationScope;
  keepClear?: KeepClear[];
  /** Defaults to "few". */
  ripple?: VariationRipple;
  seed?: number;
  timeLimitSeconds?: number;
};

const has = (list: string[] | undefined) => Array.isArray(list) && list.length > 0;

/**
 * The periods this request is allowed to move. A period the college fixed, or
 * one someone pinned by hand, is never movable — those are the two ways of
 * saying "not this one" that the app already has.
 */
export function movableCells(
  config: TimetableConfig,
  cells: Record<CellKey, Cell>,
  req: VariationRequest
): Set<CellKey> {
  const chosen = new Set<CellKey>(req.scope.cellKeys ?? []);
  for (const kc of req.keepClear ?? []) chosen.add(cellKey(kc.sectionId, kc.day, kc.period));

  const filtered = has(req.scope.sectionIds) || has(req.scope.subjectIds)
    || has(req.scope.teacherIds) || has(req.scope.days);

  if (filtered) {
    const sections = config.sections.map((s) => s.id);
    for (const sectionId of sections) {
      if (has(req.scope.sectionIds) && !req.scope.sectionIds!.includes(sectionId)) continue;
      for (const day of config.grid.days) {
        if (has(req.scope.days) && !req.scope.days!.includes(day)) continue;
        for (const p of config.grid.periods) {
          const key = cellKey(sectionId, day, p.n);
          const cell = cells[key];
          // An empty period counts: making room is often the whole point.
          if (has(req.scope.subjectIds) && !(cell?.subjectId && req.scope.subjectIds!.includes(cell.subjectId))) continue;
          if (has(req.scope.teacherIds) && !(cell?.teacherId && req.scope.teacherIds!.includes(cell.teacherId))) continue;
          chosen.add(key);
        }
      }
    }
  }

  const out = new Set<CellKey>();
  for (const key of chosen) {
    const { sectionId, day, period } = parseCellKey(key);
    const section = config.sections.find((s) => s.id === sectionId);
    if (!section || !slotExists(config.grid, section.year, day, period)) continue;
    if (isFixedSlot(config, sectionId, day, period)) continue;
    if (cells[key]?.locked) continue;
    out.add(key);
  }
  return out;
}

/**
 * The generator's question for one variation: the week exactly as it stands,
 * minus the periods that may move, plus whatever the person asked to keep clear.
 */
export function buildVariationInput(
  config: TimetableConfig,
  cells: Record<CellKey, Cell>,
  req: VariationRequest
): { input: SolverInputV2; movableKeys: CellKey[] } {
  const movable = movableCells(config, cells, req);
  const ripple = req.ripple ?? "few";

  /**
   * A period someone pinned by hand, or one the college fixed, is not part of
   * the bargain: it stays put whatever the setting says. Everything else
   * outside the chosen periods is handed over as a strong preference, not a
   * wall, so the generator can shift one when it has to.
   */
  const pinned: Record<CellKey, Cell> = {};
  const preferred: CellKey[] = [];
  for (const [key, cell] of Object.entries(cells)) {
    if (movable.has(key) || !cell.subjectId) continue;
    const { sectionId, day, period } = parseCellKey(key);
    if (cell.locked || isFixedSlot(config, sectionId, day, period) || ripple === "none") {
      pinned[key] = { ...cell, locked: true };
    } else {
      preferred.push(key);
    }
  }

  const input = buildSolverInputV2(config, pinned, {
    seed: req.seed ?? 0,
    timeLimitSeconds: req.timeLimitSeconds ?? 20,
  });

  const slotIdOf = new Map(input.slots.map((s) => [`${s.day}|${s.period}`, s.i] as const));

  /**
   * Every period that may move is still asked to stay where it is. The generator
   * moves what it must to answer the request and leaves the rest alone, so the
   * result reads like the week the person already knows.
   */
  const keepIfPossible: NonNullable<SolverInputV2["keepIfPossible"]> = [];
  const wantToStay = (key: CellKey, weight?: number) => {
    const cell = cells[key];
    if (!cell?.subjectId) return;
    const { sectionId, day, period } = parseCellKey(key);
    const slotId = slotIdOf.get(`${day}|${period}`);
    if (slotId === undefined) return;
    keepIfPossible.push({ sectionId, slotId, subjectId: cell.subjectId, weight, roomId: cell.roomId });
  };
  for (const key of movable) wantToStay(key);
  // The rest of the week, priced so that moving it is a last resort.
  for (const key of preferred) wantToStay(key, RIPPLE_PRICE[ripple]);

  const banned = [] as NonNullable<SolverInputV2["banned"]>;
  for (const kc of req.keepClear ?? []) {
    const slotId = slotIdOf.get(`${kc.day}|${kc.period}`);
    if (slotId === undefined) continue;
    banned.push({ sectionId: kc.sectionId, slotId, subjectId: kc.subjectId ?? null });
  }

  const keptOut = new Set(banned.map((b) => `${b.sectionId}|${b.slotId}|${b.subjectId ?? "*"}`));
  return {
    input: {
      ...input,
      banned,
      // Asking a period to both stay and go is a contradiction; the ask wins.
      keepIfPossible: keepIfPossible.filter(
        (k) => !keptOut.has(`${k.sectionId}|${k.slotId}|${k.subjectId}`)
          && !keptOut.has(`${k.sectionId}|${k.slotId}|*`)
      ),
      keepWeight: 70,
    },
    movableKeys: [...movable].sort(),
  };
}

export type VariationChange = {
  key: CellKey;
  before: Cell | null;
  after: Cell | null;
};

/** What actually moved between the week as it stands and a variation of it. */
export function variationChanges(
  before: Record<CellKey, Cell>,
  after: Record<CellKey, Cell>
): VariationChange[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const out: VariationChange[] = [];
  for (const key of keys) {
    const a = before[key] ?? null;
    const b = after[key] ?? null;
    const same = (a?.subjectId ?? null) === (b?.subjectId ?? null)
      && (a?.teacherId ?? null) === (b?.teacherId ?? null)
      && (a?.roomId ?? null) === (b?.roomId ?? null);
    if (!same) out.push({ key, before: a, after: b });
  }
  return out.sort((x, y) => x.key.localeCompare(y.key));
}
