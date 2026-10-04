import { parseCellKey } from "./grid";
import type { Cell, CellKey, Day, TimetableConfig } from "./types";

/**
 * Who should stand in for an absent teacher. Every free teacher gets a score
 * out of 100 from four things, each weighed by the college's own settings:
 * already teaching that class, a light day so far, the same subject, and the
 * same stream. A teacher who already has `heavyAt` periods that day scores
 * nothing for workload.
 */
export type CoverWeights = {
  teachesClass: number;
  workload: number;
  sameSubject: number;
  sameStream: number;
  /** Periods in a day from which a teacher's day counts as full. */
  heavyAt: number;
};

export const DEFAULT_COVER_WEIGHTS: CoverWeights = {
  teachesClass: 50,
  workload: 25,
  sameSubject: 15,
  sameStream: 10,
  heavyAt: 3,
};

/** One class, one period, whose teacher is away. */
export type CoverNeed = {
  day: Day;
  period: number;
  sectionId: string;
  absentTeacherId: string;
};

export type CoverCandidate = {
  teacherId: string;
  name: string;
  /** 0–100. */
  score: number;
  teachesClass: boolean;
  sameSubject: boolean;
  sameStream: boolean;
  /** Their own periods that day, plus any cover already given to them. */
  periodsToday: number;
  heavy: boolean;
};

export type CoverOptions = {
  /** Teachers not available that day at all (not in, on leave). */
  away?: Set<string>;
  /** Teachers already covering another class in this very period. */
  busy?: Set<string>;
  /** Cover periods already given to a teacher that day. */
  extra?: Map<string, number>;
  weights?: CoverWeights;
};

export function rankCover(
  cells: Record<CellKey, Cell>,
  config: Pick<TimetableConfig, "teachers" | "sections">,
  need: CoverNeed,
  opts: CoverOptions = {},
): CoverCandidate[] {
  const w = opts.weights ?? DEFAULT_COVER_WEIGHTS;
  const program = config.sections.find((s) => s.id === need.sectionId)?.program;
  const subjectId = Object.entries(cells).find(([k, c]) => {
    const at = parseCellKey(k);
    return at.sectionId === need.sectionId && at.day === need.day && at.period === need.period && c.subjectId;
  })?.[1].subjectId ?? null;

  // What each teacher does, read once from the whole week.
  const teachesHere = new Set<string>();
  const subjectsOf = new Map<string, Set<string>>();
  const programsOf = new Map<string, Set<string>>();
  const periodsOn = new Map<string, Set<number>>();
  const teachingNow = new Set<string>();
  for (const [k, c] of Object.entries(cells)) {
    if (!c.teacherId || !c.subjectId) continue;
    const at = parseCellKey(k);
    const t = c.teacherId;
    if (at.sectionId === need.sectionId) teachesHere.add(t);
    if (!subjectsOf.has(t)) subjectsOf.set(t, new Set());
    subjectsOf.get(t)!.add(c.subjectId);
    const p = config.sections.find((s) => s.id === at.sectionId)?.program;
    if (p) {
      if (!programsOf.has(t)) programsOf.set(t, new Set());
      programsOf.get(t)!.add(p);
    }
    if (at.day === need.day) {
      if (!periodsOn.has(t)) periodsOn.set(t, new Set());
      periodsOn.get(t)!.add(at.period);
      if (at.period === need.period) teachingNow.add(t);
    }
  }

  const total = w.teachesClass + w.workload + w.sameSubject + w.sameStream;
  const heavyAt = Math.max(1, w.heavyAt);
  const out: CoverCandidate[] = [];
  for (const t of config.teachers) {
    // A department placeholder is not a person who can walk into the room.
    if (t.pool || t.id === need.absentTeacherId || teachingNow.has(t.id)) continue;
    if (opts.away?.has(t.id) || opts.busy?.has(t.id)) continue;
    if (t.unavailable.some((u) => u.day === need.day && u.period === need.period)) continue;

    const teachesClass = teachesHere.has(t.id);
    const sameSubject = !!subjectId && !!subjectsOf.get(t.id)?.has(subjectId);
    const sameStream = !!program && !!programsOf.get(t.id)?.has(program);
    const periodsToday = (periodsOn.get(t.id)?.size ?? 0) + (opts.extra?.get(t.id) ?? 0);
    const light = Math.max(0, 1 - periodsToday / heavyAt);
    const raw =
      (teachesClass ? w.teachesClass : 0) +
      w.workload * light +
      (sameSubject ? w.sameSubject : 0) +
      (sameStream ? w.sameStream : 0);
    out.push({
      teacherId: t.id,
      name: t.name,
      score: total > 0 ? Math.round((100 * raw) / total) : 0,
      teachesClass,
      sameSubject,
      sameStream,
      periodsToday,
      heavy: periodsToday >= heavyAt,
    });
  }
  return out.sort((a, b) => b.score - a.score || a.periodsToday - b.periodsToday || a.name.localeCompare(b.name));
}
