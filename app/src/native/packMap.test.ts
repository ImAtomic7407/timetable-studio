import { describe, expect, it } from "vitest";
import { LIVE_TOPICS, mapPath, type PartReader } from "./packMap";

const meeting = (date: string, classId = "c1") => ({ date, period: 1, classId, className: "BCA 1A" });
const parts: Record<string, unknown> = {
  home: { me: { name: "Ana" } },
  attendance: {
    summary: { present: 3, total: 4 },
    registers: [
      { date: "2026-11-19", period: 2, subjectName: "Maths", cursor: "2026-11-19|2" },
      { date: "2026-11-19", period: 1, subjectName: "English", cursor: "2026-11-19|1" },
    ],
  },
  doubts: {
    teachers: [{ ref: "t1", name: "Rohan", subjects: ["Maths"] }],
    threads: [{ id: "th1", ref: "t1", teacherName: "Rohan", subjects: ["Maths"], last: "Hi", lastAt: "2026-11-19T10:00:00Z", unread: false, canWrite: true, paused: false }],
    messages: { th1: [{ id: "m1", fromStudent: true, text: "Sir?", at: "2026-11-19T10:00:00Z" }, { id: "m2", fromStudent: false, text: "Yes", at: "2026-11-19T10:01:00Z" }] },
  },
  requests: { requests: [{ id: "r1" }] },
  card: { code: "ABC" },
  today: { today: "2026-11-20", meetings: [meeting("2026-11-20"), meeting("2026-11-19"), meeting("2026-11-10")] },
  registers: {
    items: [
      { id: "s1", date: "2026-11-19", classId: "c1", streamCode: "BCA" },
      { id: "s2", date: "2026-11-18", classId: "c2", streamCode: "BBA" },
    ],
    classes: [{ classId: "c1" }],
  },
  messages: [{ id: "x" }],
  covers: [{ id: "k1", date: "2026-11-20" }, { id: "k2", date: "2026-11-21" }],
  board: { classes: [{ id: "bc" }], mine: [{ id: "bm" }] },
  material: { classes: [{ id: "mc" }], mine: [{ id: "mm" }] },
  leave: { requests: [] },
};
const T: Record<string, unknown> = {
  ...parts,
  doubts: {
    new: [{ id: "tt1", studentName: "Ana", rollNo: "26BCA001", className: "BCA 1A", hasPhoto: true, answered: false, paused: false, text: "Sir?" }],
    classes: [{ sectionId: "s", className: "BCA 1A", unread: 0, threads: [{ id: "tt2", studentName: "Ben", rollNo: "26BCA002", className: "BCA 1A", hasPhoto: false, answered: true, paused: true }] }],
    messages: { tt1: [{ id: "a", fromStudent: true, text: "Sir?", at: "t" }], tt2: [{ id: "b", fromStudent: false, text: "ok", at: "t" }] },
  },
};
const read = (set: Record<string, unknown>): PartReader => (n) => set[n];

describe("student paths", () => {
  const s = (p: string) => mapPath("student", p, read(parts));
  it("answers every kept path", () => {
    expect(s("/api/student/home")).toBe(parts.home);
    expect(s("/api/student/requests")).toBe(parts.requests);
    expect(s("/api/student/card")).toBe(parts.card);
    expect((s("/api/student/attendance") as { rows: unknown[] }).rows).toHaveLength(2);
  });
  it("cuts attendance by subject and limit, and ends the list on an older page", () => {
    expect((s("/api/student/attendance?subject=Maths") as { rows: unknown[] }).rows).toHaveLength(1);
    expect((s("/api/student/attendance?limit=1") as { rows: unknown[] }).rows).toHaveLength(1);
    expect(s("/api/student/attendance?before=2026-11-19%7C1")).toEqual({ rows: [] });
  });
  it("gives the doubts list without the kept messages, and a conversation with mine set from fromStudent", () => {
    expect(s("/api/student/doubts")).not.toHaveProperty("messages");
    expect(s("/api/student/doubts")).toHaveProperty("threads");
    const c = s("/api/student/doubts/th1") as { messages: { mine: boolean }[]; canWrite: boolean };
    expect(c.messages.map((m) => m.mine)).toEqual([true, false]);
    expect(c.canWrite).toBe(true);
    expect(s("/api/student/doubts/nope")).toBeUndefined();
  });
  it("does not answer what is not kept, and a student never gets a teacher path", () => {
    expect(s("/api/student/photo")).toBeUndefined();
    expect(s("/api/student/material/x/file")).toBeUndefined();
    expect(s("/api/student/material/x/files/f1")).toBeUndefined();
    expect(s("/api/student/homework/x/files/f1?preview=1")).toBeUndefined();
    expect(s("/api/class-attendance/mine")).toBeUndefined();
    expect(s("/api/messages/mine")).toBeUndefined();
  });
  it("answers nothing when the part is missing", () => {
    expect(mapPath("student", "/api/student/home", () => undefined)).toBeUndefined();
    expect(mapPath("student", "/api/student/attendance", () => undefined)).toBeUndefined();
  });
});

describe("teacher paths", () => {
  const t = (p: string) => mapPath("teacher", p, read(T));
  it("answers every kept path", () => {
    expect(t("/api/messages/mine")).toBe(parts.messages);
    expect(t("/api/leave/mine")).toBe(parts.leave);
    expect(t("/api/class-board/classes")).toEqual([{ id: "bc" }]);
    expect(t("/api/class-board/mine")).toEqual([{ id: "bm" }]);
    expect(t("/api/materials/classes")).toEqual([{ id: "mc" }]);
    expect(t("/api/materials/mine")).toEqual([{ id: "mm" }]);
  });
  it("keeps only the meetings of the days asked for", () => {
    const one = t("/api/class-attendance/mine?days=1") as { meetings: { date: string }[] };
    expect(one.meetings.map((m) => m.date)).toEqual(["2026-11-20"]);
    const two = t("/api/class-attendance/mine?days=2") as { meetings: unknown[] };
    expect(two.meetings).toHaveLength(2);
    expect((t("/api/class-attendance/mine") as { meetings: unknown[] }).meetings).toHaveLength(3);
  });
  it("filters registers by stream and class, and ends the list on an older page", () => {
    expect((t("/api/class-attendance/sheets?stream=BCA") as { items: unknown[] }).items).toHaveLength(1);
    expect((t("/api/class-attendance/sheets?classId=c2") as { items: { id: string }[] }).items[0].id).toBe("s2");
    expect((t("/api/class-attendance/sheets?before=x") as { items: unknown[] }).items).toEqual([]);
  });
  it("filters covers by one date or several", () => {
    expect(t("/api/messages/mine/covers?date=2026-11-21")).toEqual([{ id: "k2", date: "2026-11-21" }]);
    expect(t("/api/messages/mine/covers?dates=2026-11-20,2026-11-21")).toHaveLength(2);
    expect(t("/api/messages/mine/covers")).toHaveLength(2);
  });
  it("builds a conversation for a thread in either list", () => {
    const c = t("/api/doubts/tt2") as { student: { name: string }; paused: boolean; pausedUntil: null; messages: unknown[] };
    expect(c.student.name).toBe("Ben");
    expect(c.paused).toBe(true);
    expect(c.pausedUntil).toBeNull();
    expect((t("/api/doubts/tt1") as { answered: boolean }).answered).toBe(false);
    expect(t("/api/doubts/zzz")).toBeUndefined();
    expect(t("/api/doubts")).not.toHaveProperty("messages");
  });
  it("hands the lists back whole, so each post keeps the list of its files", () => {
    const files = [{ id: "f1", name: "a.pdf", caption: "Chapter 1", hasPreview: false }, { id: "f2", name: "b.png", caption: "", hasPreview: true }];
    const full = { ...parts, material: { classes: [], mine: [{ id: "m1", files }] }, board: { classes: [], mine: { homework: [{ id: "h1", files }] } } };
    expect(mapPath("teacher", "/api/materials/mine", read(full))).toEqual([{ id: "m1", files }]);
    expect(mapPath("teacher", "/api/class-board/mine", read(full))).toEqual({ homework: [{ id: "h1", files }] });
  });
  it("never answers a file of a post: the bytes come from the college or the phone's own kept copy", () => {
    for (const p of ["/api/materials/mine/m1/files/f1", "/api/materials/mine/m1/files/f1?inline=1", "/api/class-board/homework/h1/files/f1?preview=1"]) {
      expect(t(p)).toBeUndefined();
    }
  });
  it("does not answer what is not kept, and a teacher never gets a student path", () => {
    expect(t("/api/materials/mine/x/file")).toBeUndefined();
    expect(t("/api/auth/me")).toBeUndefined();
    expect(t("/api/student/home")).toBeUndefined();
  });
});

it("lists the live topics the screens use", () => {
  expect(LIVE_TOPICS).toContain("class-attendance");
  expect(LIVE_TOPICS).toContain("doubts");
});
