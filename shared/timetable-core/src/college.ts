import otherStreamsData from "../data/other-streams-2026-27.json";
import { loadCsSchoolConfig } from "./csSchool";
import type { TimetableConfig } from "./types";

/**
 * The whole college: the CS school's BCA data (untouched) plus the other
 * streams from `data/other-streams-2026-27.json` (written by
 * `scripts/generate-streams.mjs`). The rules and the weekly grid are the CS
 * school's and apply to every stream. Adding a stream is a data change only.
 */
export function loadCollegeConfig(): TimetableConfig {
  const cs = loadCsSchoolConfig();
  const o = otherStreamsData as unknown as Pick<TimetableConfig, "streams" | "sections" | "teachers" | "rooms" | "subjects" | "batchSubjects">;
  return {
    streams: [...cs.streams, ...o.streams],
    sections: [...cs.sections, ...o.sections],
    teachers: [...cs.teachers, ...o.teachers],
    // BCA's labs are BCA's once other streams have labs of their own
    rooms: [...cs.rooms.map((r) => (r.kind === "lab" ? { ...r, program: cs.streams[0].name } : r)), ...o.rooms],
    subjects: [...cs.subjects, ...o.subjects],
    batchSubjects: [...cs.batchSubjects, ...o.batchSubjects],
    rules: cs.rules,
    grid: cs.grid,
  };
}

export type StreamMetrics = {
  program: string;
  sections: number;
  realTeachers: number;
  teachersPerSection: number;
  realPeriods: number;
  periodsPerTeacher: number;
  maxTeacherLoad: number;
  poolShare: number;
};

/** Periods a section can hold in a week (days x last period, after the grid's limits). */
export function weeklySlots(config: TimetableConfig, year: number): number {
  const g = config.grid;
  const last = g.lastPeriodByYear?.[year] ?? g.periods.length;
  return g.days.reduce((n, d) => n + Math.min(last, g.lastPeriodByDay?.[d] ?? g.periods.length), 0);
}

function metricsFor(config: TimetableConfig, program: string): StreamMetrics {
  const sections = config.sections.filter((s) => s.program === program);
  const ids = new Set(sections.map((s) => s.id));
  const teacher = new Map(config.teachers.map((t) => [t.id, t]));
  const load = new Map<string, number>();
  let pool = 0;
  let planned = 0;
  for (const b of config.batchSubjects) {
    if (!ids.has(b.sectionId)) continue;
    planned += b.weeklyCount;
    const t = b.teacherId ? teacher.get(b.teacherId) : undefined;
    if (!t) continue;
    if (t.pool) pool += b.weeklyCount;
    else load.set(t.id, (load.get(t.id) ?? 0) + b.weeklyCount);
  }
  const realPeriods = [...load.values()].reduce((a, b) => a + b, 0);
  return {
    program,
    sections: sections.length,
    realTeachers: load.size,
    teachersPerSection: load.size / (sections.length || 1),
    realPeriods,
    periodsPerTeacher: realPeriods / (load.size || 1),
    maxTeacherLoad: Math.max(0, ...load.values()),
    poolShare: planned ? pool / planned : 0,
  };
}

/**
 * Checks any whole-college dataset without a hard-coded table: ids are unique,
 * everything refers to something real, no class asks for more periods than its
 * week holds, teachers stay inside their limits, and every stream keeps the
 * same teachers-per-class and periods-per-teacher as the baseline stream (BCA).
 */
export function validateCollege(
  config: TimetableConfig = loadCollegeConfig(),
  opts: { baseline?: string; ratioTolerance?: number; loadTolerance?: number; poolTolerance?: number } = {},
): { valid: boolean; errors: string[]; metrics: StreamMetrics[] } {
  const baseline = opts.baseline ?? "BCA";
  const errors: string[] = [];

  const dup = (label: string, ids: string[]) => {
    const seen = new Set<string>();
    for (const id of ids) {
      const k = id.toLowerCase();
      if (seen.has(k)) errors.push(`${label}: duplicate id '${id}'`);
      seen.add(k);
    }
  };
  dup("stream", config.streams.map((s) => s.id));
  dup("section", config.sections.map((s) => s.id));
  dup("teacher", config.teachers.map((t) => t.id));
  dup("room", config.rooms.map((r) => r.id));
  dup("subject", config.subjects.map((s) => s.id));
  const emails = config.teachers.map((t) => t.email).filter((e): e is string => !!e);
  dup("teacher email", emails);

  const streamNames = new Set(config.streams.map((s) => s.name));
  const sections = new Map(config.sections.map((s) => [s.id, s]));
  const teachers = new Map(config.teachers.map((t) => [t.id, t]));
  const rooms = new Map(config.rooms.map((r) => [r.id, r]));
  const subjects = new Map(config.subjects.map((s) => [s.id, s]));

  for (const s of config.sections) {
    if (!streamNames.has(s.program)) errors.push(`section ${s.id}: program '${s.program}' is not a stream`);
    if (!s.homeRoomId || !rooms.has(s.homeRoomId)) errors.push(`section ${s.id}: home room '${s.homeRoomId}' does not exist`);
  }

  // Fixed slots (e.g. Saturday Foundation & Mentoring) cannot move, so two of them
  // may not need the same teacher, or the same non-shared room, at the same time.
  const fixedUse = new Map<string, string>();
  for (const b of config.batchSubjects) {
    for (const f of b.fixedSlots ?? []) {
      const t = b.teacherId ? teachers.get(b.teacherId) : undefined;
      const r = b.roomId ? rooms.get(b.roomId) : undefined;
      const claims = [t && !t.pool ? `teacher ${t.id}` : null, r && !r.shared ? `room ${r.id}` : null].filter(Boolean) as string[];
      for (const c of claims) {
        const k = `${c} ${f.day} ${f.period}`;
        const other = fixedUse.get(k);
        if (other && other !== b.sectionId) errors.push(`${k}: needed by both ${other} and ${b.sectionId}`);
        fixedUse.set(k, b.sectionId);
      }
    }
  }

  const planned = new Map<string, number>();
  const load = new Map<string, number>();
  const seenPair = new Set<string>();
  for (const b of config.batchSubjects) {
    const sec = sections.get(b.sectionId);
    const sub = subjects.get(b.subjectId);
    const tag = `${b.sectionId}/${b.subjectId}`;
    if (!sec) { errors.push(`${tag}: no such section`); continue; }
    if (!sub) { errors.push(`${tag}: no such subject`); continue; }
    if (seenPair.has(tag)) errors.push(`${tag}: listed twice`);
    seenPair.add(tag);
    if (!sub.programs.includes(sec.program)) errors.push(`${tag}: subject does not belong to ${sec.program}`);
    const room = b.roomId ? rooms.get(b.roomId) : null;
    if (b.roomId && !room) errors.push(`${tag}: no such room '${b.roomId}'`);
    if (sub.kind === "lab" && room && room.kind !== "lab") errors.push(`${tag}: a lab class needs a lab room`);
    planned.set(b.sectionId, (planned.get(b.sectionId) ?? 0) + b.weeklyCount);
    if (b.teacherId) {
      const t = teachers.get(b.teacherId);
      if (!t) errors.push(`${tag}: no such teacher '${b.teacherId}'`);
      else {
        if (sub.eligibleTeacherIds.length && !sub.eligibleTeacherIds.includes(t.id)) errors.push(`${tag}: ${t.id} is not eligible for the subject`);
        if (!t.pool) load.set(t.id, (load.get(t.id) ?? 0) + b.weeklyCount);
      }
    }
    for (const f of b.fixedSlots ?? []) if (!config.grid.days.includes(f.day)) errors.push(`${tag}: fixed slot on unknown day ${f.day}`);
  }

  for (const [id, n] of planned) {
    const cap = weeklySlots(config, sections.get(id)!.year);
    if (n > cap) errors.push(`section ${id}: ${n} periods planned but the week holds only ${cap}`);
  }
  for (const [id, n] of load) {
    const t = teachers.get(id)!;
    if (n > t.maxPerWeek) errors.push(`teacher ${id}: ${n} periods a week, limit ${t.maxPerWeek}`);
  }

  const programs = config.streams.map((s) => s.name);
  const metrics = programs.map((p) => metricsFor(config, p));
  const base = metrics.find((m) => m.program === baseline);
  if (base) {
    const rt = opts.ratioTolerance ?? 0.1;
    const lt = opts.loadTolerance ?? 2;
    const pt = opts.poolTolerance ?? 0.05;
    for (const m of metrics) {
      if (m.program === baseline) continue;
      if (Math.abs(m.teachersPerSection - base.teachersPerSection) > rt) errors.push(`${m.program}: ${m.teachersPerSection.toFixed(2)} teachers per class, ${baseline} has ${base.teachersPerSection.toFixed(2)}`);
      if (Math.abs(m.periodsPerTeacher - base.periodsPerTeacher) > lt) errors.push(`${m.program}: ${m.periodsPerTeacher.toFixed(1)} periods per teacher, ${baseline} has ${base.periodsPerTeacher.toFixed(1)}`);
      if (Math.abs(m.poolShare - base.poolShare) > pt) errors.push(`${m.program}: ${(m.poolShare * 100).toFixed(0)}% outside-department periods, ${baseline} has ${(base.poolShare * 100).toFixed(0)}%`);
      if (m.maxTeacherLoad > base.maxTeacherLoad) errors.push(`${m.program}: heaviest teacher has ${m.maxTeacherLoad} periods, ${baseline}'s heaviest has ${base.maxTeacherLoad}`);
    }
  }
  return { valid: errors.length === 0, errors, metrics };
}
