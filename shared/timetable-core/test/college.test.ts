import { describe, it, expect } from "vitest";
import {
  loadCsSchoolConfig, loadCollegeConfig, validateCsSchool, validateCollege, buildSolverInput, weeklySlots,
  evaluate, cellKey, DEFAULT_RULES, type Cell, type TimetableConfig,
} from "../src";

const college = () => loadCollegeConfig();
const copy = () => structuredClone(college()) as TimetableConfig;

describe("whole-college data", () => {
  it("keeps the BCA data exactly as it was", () => {
    const cs = loadCsSchoolConfig();
    const c = college();
    expect(c.sections.slice(0, cs.sections.length)).toEqual(cs.sections);
    expect(c.teachers.slice(0, cs.teachers.length)).toEqual(cs.teachers);
    expect(c.batchSubjects.slice(0, cs.batchSubjects.length)).toEqual(cs.batchSubjects);
    expect(c.rules).toEqual(cs.rules);
    expect(c.grid).toEqual(cs.grid);
    expect(validateCsSchool().valid).toBe(true);
  });

  it("has three streams and passes every check", () => {
    const c = college();
    expect(c.streams.map((s) => s.name)).toEqual(["BCA", "B.Com", "BSc"]);
    const r = validateCollege(c);
    expect(r.errors).toEqual([]);
    expect(r.valid).toBe(true);
  });

  it("gives each new stream BCA's teachers per class, periods per teacher and outside-department share", () => {
    const m = Object.fromEntries(validateCollege().metrics.map((x) => [x.program, x]));
    for (const p of ["B.Com", "BSc"]) {
      expect(Math.abs(m[p].teachersPerSection - m.BCA.teachersPerSection)).toBeLessThanOrEqual(0.1);
      expect(Math.abs(m[p].periodsPerTeacher - m.BCA.periodsPerTeacher)).toBeLessThanOrEqual(2);
      expect(Math.abs(m[p].poolShare - m.BCA.poolShare)).toBeLessThanOrEqual(0.05);
      expect(m[p].maxTeacherLoad).toBeLessThanOrEqual(m.BCA.maxTeacherLoad);
    }
  });

  it("never gives a core subject to an outside-department stand-in", () => {
    const c = college();
    const pool = new Set(c.teachers.filter((t) => t.pool).map((t) => t.id));
    const sub = new Map(c.subjects.map((s) => [s.id, s]));
    const secs = new Map(c.sections.map((s) => [s.id, s]));
    for (const b of c.batchSubjects) {
      if (secs.get(b.sectionId)!.program === "BCA") continue;
      if (b.teacherId && pool.has(b.teacherId)) expect(sub.get(b.subjectId)!.category).toBe("pool");
    }
  });

  it("keeps each new stream's teachers, rooms and ids to itself", () => {
    const c = college();
    const sec = new Map(c.sections.map((s) => [s.id, s]));
    const progOf = (id: string) => sec.get(id)!.program;
    const teacherProgs = new Map<string, Set<string>>();
    const roomProgs = new Map<string, Set<string>>();
    const pool = new Set(c.teachers.filter((t) => t.pool).map((t) => t.id));
    for (const b of c.batchSubjects) {
      if (b.teacherId && !pool.has(b.teacherId)) (teacherProgs.get(b.teacherId) ?? teacherProgs.set(b.teacherId, new Set()).get(b.teacherId)!).add(progOf(b.sectionId));
      if (b.roomId) (roomProgs.get(b.roomId) ?? roomProgs.set(b.roomId, new Set()).get(b.roomId)!).add(progOf(b.sectionId));
    }
    for (const [t, p] of teacherProgs) expect({ t, n: p.size }).toEqual({ t, n: 1 });
    for (const [r, p] of roomProgs) expect({ r, n: p.size }).toEqual({ r, n: 1 });
  });

  it("holds every class inside its week, first-year classes included", () => {
    const c = college();
    expect(weeklySlots(c, 1)).toBe(29);
    expect(weeklySlots(c, 2)).toBe(34);
  });

  it("tells the solver which labs each stream's loose lab classes may use", () => {
    const c = college();
    const input = buildSolverInput(c, {}, { timeLimitSeconds: 1, seed: 0, workers: 1 });
    const prog = new Map(c.sections.map((s) => [s.id, s.program]));
    const labsOf = (p: string) => new Set(c.rooms.filter((r) => r.kind === "lab" && r.program === p).map((r) => r.id));
    expect(labsOf("BCA").size).toBeGreaterThan(0);
    const loose = input.classes.filter((k) => k.kind === "lab" && !k.roomId);
    const seen = new Set<string>();
    for (const k of loose) {
      seen.add(prog.get(k.sectionId)!);
      expect(new Set(k.labRoomIds)).toEqual(labsOf(prog.get(k.sectionId)!));
    }
    expect([...seen].sort()).toEqual(["B.Com", "BCA"]); // both a CS and a commerce stream exercise it
    // pinned lab classes stay with their own stream's labs
    for (const b of c.batchSubjects) {
      const r = b.roomId ? c.rooms.find((x) => x.id === b.roomId) : undefined;
      if (r?.kind === "lab") expect(r.program).toBe(prog.get(b.sectionId));
    }
    // BCA alone: nothing is owned, so nothing is restricted
    const cs = buildSolverInput(loadCsSchoolConfig(), {}, { timeLimitSeconds: 1, seed: 0, workers: 1 });
    expect(cs.classes.every((k) => k.labRoomIds === null)).toBe(true);
  });

  it("uses every lab of a stream, not just two of them", () => {
    const c = college();
    const used = new Set(c.batchSubjects.map((b) => b.roomId));
    for (const r of c.rooms.filter((x) => x.kind === "lab" && x.program === "BSc" && /PHY|CHEM/.test(x.id))) expect(used.has(r.id)).toBe(true);
  });

  it("is generated the same way every time", () => {
    expect(JSON.stringify(loadCollegeConfig())).toBe(JSON.stringify(loadCollegeConfig()));
  });
});

describe("the checks actually catch mistakes", () => {
  it("rejects two fixed classes that need the same teacher at the same time", () => {
    const c = copy();
    const fm = c.batchSubjects.filter((b) => b.subjectId === "BSC-FM");
    fm[1].teacherId = fm[0].teacherId;
    expect(validateCollege(c).errors.join()).toMatch(/needed by both/);
  });
  it("rejects a repeated id", () => {
    const c = copy();
    c.sections.push({ ...c.sections[c.sections.length - 1] });
    expect(validateCollege(c).errors.join()).toMatch(/duplicate id/);
  });
  it("rejects a teacher over the weekly limit", () => {
    const c = copy();
    const b = c.batchSubjects.find((x) => x.sectionId.startsWith("BCOM") && x.teacherId && !c.teachers.find((t) => t.id === x.teacherId)!.pool)!;
    b.weeklyCount = 40;
    expect(validateCollege(c).valid).toBe(false);
  });
  it("rejects a class that does not fit its week", () => {
    const c = copy();
    const b = c.batchSubjects.find((x) => x.sectionId === "BSC-1-A" && x.teacherId === null)!;
    b.weeklyCount = 30;
    expect(validateCollege(c).errors.join()).toMatch(/week holds only/);
  });
  it("rejects a lab class in an ordinary room", () => {
    const c = copy();
    const lab = c.subjects.find((s) => s.id.startsWith("BSC") && s.kind === "lab")!;
    const b = c.batchSubjects.find((x) => x.subjectId === lab.id)!;
    b.roomId = c.sections.find((s) => s.id === b.sectionId)!.homeRoomId;
    expect(validateCollege(c).errors.join()).toMatch(/needs a lab room/);
  });
  it("rejects a stream that breaks the BCA ratio", () => {
    const c = copy();
    c.teachers = c.teachers.filter((t) => !(t.department === "Commerce Computing"));
    c.batchSubjects = c.batchSubjects.map((b) => (c.teachers.some((t) => t.id === b.teacherId) || !b.teacherId ? b : { ...b, teacherId: null }));
    expect(validateCollege(c).valid).toBe(false);
  });
  it("accepts a new stream added as data only", () => {
    const c = copy();
    const swap = (s: string) => s.replace(/BCOM/g, "BBA").replace(/B\.Com/g, "BBA").replace(/bcom/g, "bba");
    const extra = JSON.parse(swap(JSON.stringify({
      streams: c.streams.filter((s) => s.id === "bcom"),
      sections: c.sections.filter((s) => s.program === "B.Com"),
      teachers: c.teachers.filter((t) => /Accounting|Business|Economics|Commerce Computing/.test(t.department)),
      rooms: c.rooms.filter((r) => /^BCOM|^R-5/.test(r.id)),
      subjects: c.subjects.filter((s) => s.programs.includes("B.Com")),
      batchSubjects: c.batchSubjects.filter((b) => b.sectionId.startsWith("BCOM")),
    })));
    // rename teachers/emails/rooms so they do not collide with B.Com's
    const tag = (s: string) => s + "-x";
    extra.teachers.forEach((t: any) => { t.id = tag(t.id); t.email = "x." + t.email; });
    const tmap = (id: string | null) => (id && !id.startsWith("pool-") ? tag(id) : id);
    extra.subjects.forEach((s: any) => (s.eligibleTeacherIds = s.eligibleTeacherIds.map(tmap)));
    extra.batchSubjects.forEach((b: any) => (b.teacherId = tmap(b.teacherId)));
    const rmap = (id: string | null) => (id && /^R-5/.test(id) ? id.replace("R-5", "R-9") : id);
    extra.rooms.forEach((r: any) => (r.id = rmap(r.id)));
    extra.sections.forEach((s: any) => (s.homeRoomId = rmap(s.homeRoomId)));
    extra.batchSubjects.forEach((b: any) => (b.roomId = rmap(b.roomId)));
    for (const k of ["streams", "sections", "teachers", "rooms", "subjects", "batchSubjects"] as const) (c as any)[k].push(...extra[k]);
    const r = validateCollege(c);
    expect(r.errors).toEqual([]);
    expect(r.metrics.map((m) => m.program)).toContain("BBA");
  });
});

describe("a teacher is not tied to one stream", () => {
  // The office sets who teaches each subject in each class (one row per class
  // and subject). The generated streams happen to keep their own teachers (see
  // above), but nothing requires it: the only teacher checks are "allowed for
  // this subject" and "not in two places at once".
  it("lets a BCA teacher take a B.Com class, and refuses only a same-hour double booking", () => {
    const c = copy();
    const streamOf = new Map(c.sections.map((s) => [s.id, s.program]));
    const subjects = new Map(c.subjects.map((s) => [s.id, s]));
    const teachers = new Map(c.teachers.map((t) => [t.id, t]));
    const load = (id: string) => c.batchSubjects.filter((b) => b.teacherId === id).reduce((n, b) => n + b.weeklyCount, 0);
    const bca = c.teachers.filter((t) => !t.pool && c.batchSubjects.some((b) => b.teacherId === t.id && streamOf.get(b.sectionId) === "BCA"))
      .sort((a, b) => load(a.id) - load(b.id))[0];
    const row = c.batchSubjects.find((b) => streamOf.get(b.sectionId) === "B.Com" && subjects.get(b.subjectId)!.kind === "theory"
      && b.teacherId && !teachers.get(b.teacherId)!.pool && !b.fixedSlots?.length)!;
    const sub = subjects.get(row.subjectId)!;
    sub.eligibleTeacherIds = [...new Set([...sub.eligibleTeacherIds, bca.id])];
    row.teacherId = bca.id;

    const errors = validateCollege(c).errors.filter((e) => e.includes(bca.id) || e.includes(`${row.sectionId}/${row.subjectId}`));
    expect(errors).toEqual([]);
    const placed = buildSolverInput(c, {}, { timeLimitSeconds: 5 }).classes.find((k) => k.sectionId === row.sectionId && k.subjectId === row.subjectId)!;
    expect(placed.teacherId).toBe(bca.id);

    const bcaRow = c.batchSubjects.find((b) => b.teacherId === bca.id && streamOf.get(b.sectionId) === "BCA")!;
    const at = (sectionId: string, subjectId: string, period: number): [string, Cell] =>
      [cellKey(sectionId, "Monday", period), { subjectId, teacherId: bca.id, roomId: null, locked: false, note: "" }];
    const clashes = (cells: Record<string, Cell>) => evaluate({
      cells, sections: c.sections, subjects: Object.fromEntries(subjects), teachers: Object.fromEntries(teachers),
      batchSubjects: c.batchSubjects, sharedRoomIds: new Set(), labRoomIds: new Set(),
      rules: Object.fromEntries(DEFAULT_RULES.filter((r) => r.id === "teacher-clash").map((r) => [r.id, r])), grid: c.grid,
    });
    expect(clashes(Object.fromEntries([at(bcaRow.sectionId, bcaRow.subjectId, 1), at(row.sectionId, row.subjectId, 2)]))).toHaveLength(0);
    expect(clashes(Object.fromEntries([at(bcaRow.sectionId, bcaRow.subjectId, 1), at(row.sectionId, row.subjectId, 1)]))).toHaveLength(1);
  });
});
