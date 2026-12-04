import { describe, expect, it } from "vitest";
import { addPick, picksOf, removePick, suggestions } from "./audience";
import { audienceText, draftOf, draftProblem, emptyDraft, payload, type Notice, type Targets } from "./noticeBoard";

const TODAY = "2026-10-14";
const TARGETS: Targets = {
  streams: [{ id: "s-bca", name: "BCA", code: "BCA" }, { id: "s-bsc", name: "BSc IT", code: "BSCIT" }],
  classes: [
    { id: "c-a", name: "BCA 1st sem · A", streamId: "s-bca", year: 1 },
    { id: "c-b", name: "BCA 1st sem · B", streamId: "s-bca", year: 1 },
    { id: "c-x", name: "BSc IT 1st sem · A", streamId: "s-bsc", year: 1 },
  ],
};
const FOUND = {
  students: [{ id: "st-asha", name: "Asha Kumari", rollNo: "26BCA001", className: "BCA 1st sem · A" }],
  teachers: [{ id: "u-rohan", name: "Rohan" }],
};
const asha = { kind: "student" as const, id: "st-asha", name: "Asha Kumari (26BCA001)" };
const rohan = { kind: "teacher" as const, id: "u-rohan", name: "Rohan" };
const base = { ...emptyDraft(), title: "Meet the principal" };

describe("the To box", () => {
  it("shows what is chosen in one order: all students, streams, classes, students, teachers", () => {
    let d = addPick(base, rohan, TARGETS);
    d = addPick(d, asha, TARGETS);
    d = addPick(d, { kind: "class", id: "c-x", name: "BSc IT 1st sem · A" }, TARGETS);
    d = addPick(d, { kind: "stream", id: "s-bca", name: "BCA" }, TARGETS);
    expect(picksOf(d, TARGETS).map((p) => [p.kind, p.name])).toEqual([
      ["stream", "BCA"], ["class", "BSc IT 1st sem · A"], ["student", "Asha Kumari (26BCA001)"], ["teacher", "Rohan"],
    ]);
  });

  it("all students drops streams, classes and named students but keeps teachers", () => {
    let d = addPick(base, asha, TARGETS);
    d = addPick(d, rohan, TARGETS);
    d = addPick(d, { kind: "class", id: "c-a", name: "BCA 1st sem · A" }, TARGETS);
    d = addPick(d, { kind: "everyone", id: "everyone", name: "All students" }, TARGETS);
    expect(picksOf(d, TARGETS).map((p) => p.name)).toEqual(["All students", "Rohan"]);
    expect(payload(d)).toMatchObject({ everyone: true, streamIds: [], classIds: [], studentIds: [], teacherIds: ["u-rohan"] });
  });

  it("removes one choice and never adds the same one twice", () => {
    let d = addPick(addPick(base, asha, TARGETS), asha, TARGETS);
    expect(d.people).toHaveLength(1);
    d = removePick(addPick(d, rohan, TARGETS), asha);
    expect(payload(d)).toMatchObject({ studentIds: [], teacherIds: ["u-rohan"] });
    const all = addPick(d, { kind: "everyone", id: "everyone", name: "All students" }, TARGETS);
    expect(removePick(all, { kind: "everyone", id: "everyone", name: "All students" }).everyone).toBe(false);
  });

  it("suggests matching classes, streams and found people, leaving out what is chosen or covered", () => {
    const names = (text: string, d = base, found = FOUND) => suggestions(text, d, TARGETS, found).map((s) => s.name);
    expect(names("bca", base, { students: [], teachers: [] })).toEqual(["BCA", "BCA 1st sem · A", "BCA 1st sem · B"]);
    expect(names("as")).toEqual(["Asha Kumari (26BCA001)", "Rohan"]);
    // Asha is already chosen; BCA's classes are covered by the stream.
    const d = addPick(addPick(base, asha, TARGETS), { kind: "stream", id: "s-bca", name: "BCA" }, TARGETS);
    expect(names("bca", d, { students: [], teachers: [] })).toEqual([]);
    expect(names("as", d)).toEqual(["Rohan"]);
    // With all students chosen, only teachers are left to add.
    const all = addPick(base, { kind: "everyone", id: "everyone", name: "All students" }, TARGETS);
    expect(names("", all)).toEqual(["Rohan"]);
    expect(suggestions("as", base, TARGETS, FOUND)[0]).toMatchObject({ kind: "student", hint: "BCA 1st sem · A" });
  });

  it("with nothing typed offers all students and the streams", () => {
    expect(suggestions("", base, TARGETS, null).map((s) => s.name)).toEqual(["All students", "BCA", "BSc IT"]);
  });
});

describe("notices to people", () => {
  it("needs someone to send it to", () => {
    expect(draftProblem(base, TODAY)).toMatch(/all students, a stream, a class, students or teachers/);
    expect(draftProblem(addPick(base, rohan, TARGETS), TODAY)).toBeNull();
    expect(draftProblem(addPick(base, asha, TARGETS), TODAY)).toBeNull();
  });

  it("opens a notice's people when changing it, and names them in the list", () => {
    const n: Notice = {
      id: "n1", title: "t", body: "", until: null, everyone: true, byTeacher: false, authorName: "Registrar",
      to: [{ kind: "teacher", id: "u-rohan", name: "Rohan" }], createdAt: `${TODAY}T05:00:00Z`, updatedAt: `${TODAY}T05:00:00Z`,
    };
    expect(draftOf(n)).toMatchObject({ everyone: true, people: [rohan] });
    expect(audienceText(n)).toBe("All students, Rohan");
    const m: Notice = { ...n, everyone: false, to: [{ kind: "student", id: "st-asha", name: "Asha Kumari (26BCA001)" }, ...n.to] };
    expect(draftOf(m).people).toEqual([asha, rohan]);
    expect(audienceText(m)).toBe("Asha Kumari (26BCA001), Rohan");
  });
});
