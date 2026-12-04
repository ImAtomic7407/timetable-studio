import { describe, expect, it } from "vitest";
import { opensPerson, teacherLinks } from "./thingLinks";

const ids = new Set(["mr-rohan"]);

describe("a person's name opens their card only when it can", () => {
  it("a teacher on the timetable's list opens; a name not on it stays plain text", () => {
    expect(opensPerson("teacher", "mr-rohan", ids, [])).toBe(true);
    expect(opensPerson("teacher", "someone-else", ids, ["teachers"])).toBe(false);
    expect(opensPerson("teacher", "", ids, ["teachers"])).toBe(false);
  });
  it("a student opens only for a sign-in that may open the student list", () => {
    expect(opensPerson("student", "p1", ids, ["students"])).toBe(true);
    expect(opensPerson("student", "p1", ids, ["overview", "records"])).toBe(false);
    expect(opensPerson("student", null, ids, ["students"])).toBe(false);
  });
});

describe("a teacher's card lists only pages this sign-in may open", () => {
  it("one 'Their timetable', the editor before the class timetables", () => {
    const l = teacherLinks(["editor", "classes", "leave"]);
    expect(l.map((x) => x.route)).toEqual(["editor", "leave"]);
    expect(teacherLinks(["classes"]).map((x) => x.route)).toEqual(["classes"]);
  });
  it("nothing for a sign-in with none of those pages", () => {
    expect(teacherLinks(["overview"])).toEqual([]);
  });
});
