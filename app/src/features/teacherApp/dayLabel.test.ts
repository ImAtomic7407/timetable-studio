import { describe, expect, it } from "vitest";
import { coverNote, labelFor, othersClass, outcomeOf, type Item } from "./day";
import type { Meeting } from "./classAttendance";

const cls: Item = {
  kind: "class", n: 5, s: 13 * 60 + 5, e: 13 * 60 + 55, start: "13:05", end: "13:55",
  lesson: { sectionId: "bca-1-c", sectionName: "BCA 1st sem · C", subjectName: "Operating System Lab", roomName: "Computer Lab 2" },
  cover: null,
};
const evening = 18 * 60;

const meeting: Meeting = {
  date: "2026-12-04", period: 5, classId: "bca1c", className: "BCA 1st sem · C", subjectName: "Operating System Lab",
  startsAt: "13:05", endsAt: "13:55", roomName: "Computer Lab 2", cover: false, sheet: null, canOpen: false, away: "not_in",
};

describe("what became of a finished class", () => {
  it("taught: the teacher's own register was taken", () => {
    expect(outcomeOf({ ...meeting, sheet: { id: "s1", present: 20, total: 24 } })).toBe("taught");
  });

  it("taken by: another teacher's register is on the class (cover, or a cover since handed back)", () => {
    expect(outcomeOf({ ...meeting, coveredBy: "Mr. Rohan", takenBy: "Mr. Rohan" })).toEqual({ takenBy: "Mr. Rohan" });
    expect(outcomeOf({ ...meeting, coveredBy: null, takenBy: "Mr. Rohan" })).toEqual({ takenBy: "Mr. Rohan" });
  });

  it("not taken: the college has no register for it, even with a cover named", () => {
    expect(outcomeOf(meeting)).toBe("not_taken");
    expect(outcomeOf({ ...meeting, coveredBy: "Mr. Rohan", takenBy: null })).toBe("not_taken");
  });

  it("no answer without the college's record (not signed in to the server)", () => {
    expect(outcomeOf(null)).toBeNull();
    expect(outcomeOf(undefined)).toBeNull();
  });
});

describe("label on a finished class", () => {
  it("says Taught, Taken by …, or Not taken from the record", () => {
    expect(labelFor(cls, evening, "taught")).toBe("Taught");
    expect(labelFor(cls, evening, { takenBy: "Mr. Rohan" })).toBe("Taken by Mr. Rohan");
    expect(labelFor(cls, evening, "not_taken")).toBe("Not taken");
  });

  it("never claims the class was taught from the clock alone", () => {
    expect(labelFor(cls, evening, null)).toBe("Ended");
    expect(labelFor(cls, evening)).toBe("Ended");
  });

  it("leaves free periods and classes still to come as they were", () => {
    expect(labelFor({ ...cls, kind: "free", lesson: null }, evening)).toBe("Done");
    expect(labelFor(cls, 13 * 60 + 10, "not_taken")).toBe("Now · 45 min left");
    expect(labelFor(cls, 12 * 60 + 30)).toBe("Starts in 35 min");
  });
});

describe("a class someone else is taking", () => {
  it("is not the teacher's to mark: covered by or taken by another teacher", () => {
    expect(othersClass({ ...meeting, coveredBy: "Mr. Rohan" })).toBe("Mr. Rohan");
    expect(othersClass({ ...meeting, takenBy: "Ms. Siya" })).toBe("Ms. Siya");
    expect(othersClass(meeting)).toBeNull();
    expect(othersClass({ ...meeting, coveredBy: null, takenBy: null })).toBeNull();
  });
});

describe("the line under a class someone else is taking", () => {
  it("names the cover teacher; once their register is in, the finished card's own word says it", () => {
    expect(coverNote({ ...meeting, coveredBy: "Mr. Rohan", takenBy: null }, false)).toBe("Covered by Mr. Rohan");
    expect(coverNote({ ...meeting, coveredBy: "Mr. Rohan", takenBy: null }, true)).toBe("Covered by Mr. Rohan");
    expect(coverNote({ ...meeting, coveredBy: "Mr. Rohan", takenBy: "Mr. Rohan" }, false)).toBe("Taken by Mr. Rohan");
    expect(coverNote({ ...meeting, coveredBy: "Mr. Rohan", takenBy: "Mr. Rohan" }, true)).toBeNull();
  });

  it("says nothing on the teacher's own class", () => {
    expect(coverNote(meeting, false)).toBeNull();
    expect(coverNote({ ...meeting, sheet: { id: "s1", present: 1, total: 2 } }, true)).toBeNull();
  });
});
