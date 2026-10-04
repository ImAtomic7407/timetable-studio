import { describe, it, expect } from "vitest";
import { rankCover, DEFAULT_COVER_WEIGHTS, cellKey, type Cell, type Teacher, type Section } from "../src";

const teacher = (id: string, extra: Partial<Teacher> = {}): Teacher => ({
  id, name: id, department: "CS", email: "", maxPerDay: 4, maxPerWeek: 24, unavailable: [],
  prefersEarly: false, note: "", primarySubjectIds: [], ...extra,
});
const section = (id: string, program: string): Section => ({ id, name: id, program, year: 1, section: "A" });
const c = (subjectId: string, teacherId: string): Cell => ({ subjectId, teacherId, roomId: "R", locked: false, note: "" });

const config = {
  teachers: ["absent", "classmate", "subjectmate", "streammate", "stranger", "busy"].map((t) => teacher(t)),
  sections: [section("A", "BCA"), section("B", "BCA"), section("M", "MCA")],
};
// Monday period 2, class A, maths: its teacher is away.
const cells: Record<string, Cell> = {
  [cellKey("A", "Monday", 2)]: c("maths", "absent"),
  [cellKey("A", "Tuesday", 1)]: c("english", "classmate"), // teaches class A
  [cellKey("B", "Tuesday", 1)]: c("maths", "subjectmate"), // teaches maths elsewhere, same stream
  [cellKey("B", "Tuesday", 2)]: c("physics", "streammate"), // same stream only
  [cellKey("M", "Tuesday", 3)]: c("chemistry", "stranger"), // other stream
  [cellKey("M", "Monday", 2)]: c("chemistry", "busy"), // teaching at that very hour
};
const need = { day: "Monday" as const, period: 2, sectionId: "A", absentTeacherId: "absent" };

describe("cover suggestions", () => {
  it("scores by class, workload, subject and stream in the college's weights", () => {
    const ranked = rankCover(cells, config, need);
    expect(ranked.map((r) => [r.teacherId, r.score])).toEqual([
      ["classmate", 85], // 50 class + 25 light day + 10 stream
      ["subjectmate", 50], // 25 + 15 + 10
      ["streammate", 35], // 25 + 10
      ["stranger", 25], // light day only
    ]);
  });

  it("never offers the absent teacher, anyone teaching then, away, or unavailable", () => {
    const withBlock = { ...config, teachers: config.teachers.map((t) =>
      t.id === "streammate" ? { ...t, unavailable: [{ day: "Monday" as const, period: 2 }] } : t) };
    const ids = rankCover(cells, withBlock, need, { away: new Set(["stranger"]) }).map((r) => r.teacherId);
    expect(ids).toEqual(["classmate", "subjectmate"]);
  });

  it("never offers a department placeholder, even one that teaches the class", () => {
    const withDept = { ...config, teachers: config.teachers.map((t) => (t.id === "classmate" ? { ...t, pool: true } : t)) };
    expect(rankCover(cells, withDept, need).map((r) => r.teacherId)).not.toContain("classmate");
  });

  it("a full day scores nothing for workload; cover already given counts toward it", () => {
    const full = rankCover(cells, config, need, { extra: new Map([["classmate", 3]]) });
    const cm = full.find((r) => r.teacherId === "classmate")!;
    expect(cm).toMatchObject({ periodsToday: 3, heavy: true, score: 60 });
    expect(full[0].teacherId).toBe("classmate"); // still knows the class best
  });

  it("follows changed weights", () => {
    const streamFirst = { ...DEFAULT_COVER_WEIGHTS, teachesClass: 0, sameStream: 100 };
    const top = rankCover(cells, config, need, { weights: streamFirst });
    expect(top.find((r) => r.teacherId === "stranger")!.score)
      .toBeLessThan(top.find((r) => r.teacherId === "streammate")!.score);
  });
});
