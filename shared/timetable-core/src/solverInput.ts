import { slotExists, parseCellKey } from "./grid";
import { type TimetableConfig, type Cell, type Day } from "./types";
import { loadCsSchoolConfig } from "./csSchool";

export type SolverSlot = { i: number; day: Day; period: number };

export type SolverSection = {
  id: string;
  year: number;
  slotIds: number[];
};

export type SolverTeacher = {
  id: string;
  pool: boolean;
  maxPerDay: number;
  maxPerWeek: number;
  unavailableSlotIds: number[];
};

export type SolverRoom = {
  id: string;
  kind: "room" | "lab" | "hall";
  shared: boolean;
};

export type SolverClass = {
  id: string;
  sectionId: string;
  subjectId: string;
  kind: "theory" | "lab" | "fixed";
  teacherId: string | null;
  periods: number;
  roomId: string | null;
  roomKind: "room" | "lab" | "hall";
  preferredPeriods: number[];
  avoidPeriods: number[];
  combinedWithSectionId: string | null;
  /** Labs this class may use; null means any lab, an empty list means none. */
  labRoomIds: string[] | null;
};

export type SolverLockedPlacement = {
  sectionId: string;
  slotId: number;
  subjectId: string;
  teacherId: string | null;
  roomId: string | null;
};

/** A slot the person asked to keep clear. No subject means keep it empty. */
export type SolverBannedPlacement = {
  sectionId: string;
  slotId: number;
  subjectId: string | null;
};

/**
 * Where a class already sits: moving it is allowed, but counts against the
 * result. `weight` is what moving this one costs — leave it out and the
 * request's own `keepWeight` applies. 100 means it may not move at all.
 */
export type SolverKeepPlacement = {
  sectionId: string;
  slotId: number;
  subjectId: string;
  weight?: number;
  /** The lab it sits in now, so a class that has not moved keeps its room. */
  roomId?: string | null;
};

export type SolverRule = {
  id: string;
  weight: number;
  params: Record<string, number>;
};

export type SolverInputV2 = {
  slots: SolverSlot[];
  lunchAfter: number;
  sections: SolverSection[];
  teachers: SolverTeacher[];
  rooms: SolverRoom[];
  classes: SolverClass[];
  locked: SolverLockedPlacement[];
  banned?: SolverBannedPlacement[];
  keepIfPossible?: SolverKeepPlacement[];
  keepWeight?: number;
  rules: SolverRule[];
  timeLimitSeconds: number;
  workers: number;
  seed: number;
};

export const buildSolverInput = (
  config: TimetableConfig,
  cells: Record<string, Cell>,
  opts: { timeLimitSeconds?: number; seed?: number; workers?: number } = {}
) => buildSolverInputV2(config, cells, opts);

/** The setup without the streams switched off: their classes and subjects are dropped. */
export function activeConfig(config: TimetableConfig): TimetableConfig {
  const off = new Set((config.streams ?? []).filter((s) => s.enabled === false).map((s) => s.name));
  if (off.size === 0) return config;
  const keep = new Set(config.sections.filter((s) => !off.has(s.program)).map((s) => s.id));
  return {
    ...config,
    sections: config.sections.filter((s) => keep.has(s.id)),
    batchSubjects: config.batchSubjects.filter((b) => keep.has(b.sectionId)),
  };
}

export function buildSolverInputV2(
  fullConfig: TimetableConfig,
  cells: Record<string, Cell>,
  opts: { timeLimitSeconds?: number; seed?: number; workers?: number } = {}
): SolverInputV2 {
  const config = activeConfig(fullConfig);
  const grid = config.grid || loadCsSchoolConfig().grid;

  // 1. Global slot list
  const slots: SolverSlot[] = [];
  const slotIndexMap = new Map<string, number>();

  let i = 0;
  for (const day of grid.days) {
    for (const p of grid.periods) {
      slots.push({ i, day, period: p.n });
      slotIndexMap.set(`${day}|${p.n}`, i);
      i++;
    }
  }

  // 2. Sections
  const sections: SolverSection[] = config.sections.map((s) => {
    const slotIds: number[] = [];
    for (const day of grid.days) {
      for (const p of grid.periods) {
        if (slotExists(grid, s.year, day, p.n)) {
          const idx = slotIndexMap.get(`${day}|${p.n}`);
          if (idx !== undefined) slotIds.push(idx);
        }
      }
    }
    return {
      id: s.id,
      year: s.year,
      slotIds,
    };
  });

  // 3. Teachers
  const teachers: SolverTeacher[] = config.teachers.map((t) => {
    const unavailableSlotIds: number[] = [];
    for (const un of t.unavailable) {
      const idx = slotIndexMap.get(`${un.day}|${un.period}`);
      if (idx !== undefined) unavailableSlotIds.push(idx);
    }
    return {
      id: t.id,
      pool: t.pool ?? false,
      maxPerDay: t.maxPerDay,
      maxPerWeek: t.maxPerWeek,
      unavailableSlotIds,
    };
  });

  // 4. Rooms
  const rooms: SolverRoom[] = config.rooms.map((r) => ({
    id: r.id,
    kind: r.kind,
    shared: r.shared,
  }));

  // 5. Classes (from batchSubjects)
  const subjectsMap = new Map(config.subjects.map((s) => [s.id, s]));
  const classes: SolverClass[] = [];

  // A lab with a program belongs to that program; a lab with none is open to everyone. A program's loose lab classes may use its
  // own labs and the open ones, so one stream never takes another's lab.
  const sectionProgram = new Map(config.sections.map((s) => [s.id, s.program]));
  const labRooms = new Set(config.rooms.filter((r) => r.kind === "lab").map((r) => r.id));
  const labOwner = new Map<string, string>();
  for (const r of config.rooms) if (r.kind === "lab" && r.program) labOwner.set(r.id, r.program);
  const labsFor = (program: string): string[] | null => labOwner.size === 0 ? null : [...labRooms].filter((id) => !labOwner.has(id) || labOwner.get(id) === program);

  for (const bs of config.batchSubjects) {
    if (bs.weeklyCount <= 0) continue;
    const sub = subjectsMap.get(bs.subjectId);
    const kind = sub?.kind ?? "theory";
    // A hall is neither a classroom nor a lab: the Activity gathering puts
    // several classes in one at the same time, so say so rather than calling
    // it a room the solver would then guard against double-booking.
    const pinnedRoom = bs.roomId ? config.rooms.find((r) => r.id === bs.roomId) : undefined;
    const roomKind = kind === "lab" ? "lab" : pinnedRoom?.kind === "hall" ? "hall" : "room";

    classes.push({
      id: `${bs.sectionId}::${bs.subjectId}`,
      sectionId: bs.sectionId,
      subjectId: bs.subjectId,
      kind,
      teacherId: bs.teacherId,
      periods: bs.weeklyCount,
      roomId: bs.roomId,
      roomKind,
      preferredPeriods: bs.preferredPeriods ?? [],
      avoidPeriods: bs.avoidPeriods ?? [],
      combinedWithSectionId: bs.combinedWithSectionId ?? null,
      labRoomIds: kind === "lab" && !bs.roomId ? labsFor(sectionProgram.get(bs.sectionId) ?? "") : null,
    });
  }

  // 6. Locked placements
  const locked: SolverLockedPlacement[] = [];
  const lockedAt = new Set<string>();

  /**
   * The college's own fixed blocks go in first and are not negotiable, whether
   * or not anyone has opened this week yet: a draft nobody has touched must
   * still come out of the generator with Foundation & Mentoring and Activity
   * exactly where the college put them.
   */
  for (const bs of config.batchSubjects) {
    if (bs.weeklyCount <= 0) continue;
    for (const slot of bs.fixedSlots ?? []) {
      const sec = config.sections.find((s) => s.id === bs.sectionId);
      if (!sec || !slotExists(grid, sec.year, slot.day, slot.period)) continue;
      const slotId = slotIndexMap.get(`${slot.day}|${slot.period}`);
      if (slotId === undefined) continue;
      locked.push({
        sectionId: bs.sectionId,
        slotId,
        subjectId: bs.subjectId,
        teacherId: bs.teacherId,
        roomId: bs.roomId,
      });
      lockedAt.add(`${bs.sectionId}|${slotId}`);
    }
  }

  for (const [cellKeyStr, cell] of Object.entries(cells)) {
    if (!cell.locked || !cell.subjectId) continue;
    const { sectionId, day, period } = parseCellKey(cellKeyStr);
    const sec = config.sections.find((s) => s.id === sectionId);
    if (!sec || !slotExists(grid, sec.year, day, period)) continue;

    const slotId = slotIndexMap.get(`${day}|${period}`);
    if (slotId !== undefined) {
      // A fixed block already claimed this slot; a stale cell must not
      // contradict it with a second placement for the same section and slot.
      if (lockedAt.has(`${sectionId}|${slotId}`)) continue;
      locked.push({
        sectionId,
        slotId,
        subjectId: cell.subjectId,
        teacherId: cell.teacherId,
        roomId: cell.roomId,
      });
    }
  }

  // 7. Rules
  const rules: SolverRule[] = config.rules.map((r) => ({
    id: r.id,
    weight: r.weight,
    params: r.params ?? {},
  }));

  return {
    slots,
    lunchAfter: grid.lunchAfter ?? 3,
    sections,
    teachers,
    rooms,
    classes,
    locked,
    rules,
    timeLimitSeconds: opts.timeLimitSeconds ?? 60,
    workers: opts.workers ?? 8,
    seed: opts.seed ?? 0,
  };
}
