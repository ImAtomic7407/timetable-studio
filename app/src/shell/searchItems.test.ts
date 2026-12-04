import { describe, expect, it } from "vitest";
import type { Route } from "../store/store";
import { officeItems, opensFor, studentHit, PAGE_WORDS } from "./searchItems";
import { NAV } from "./nav";
import { rank } from "../ui/search";

const data = (routes: Route[]) => ({
  routes,
  label: (_r: Route, f: string) => f,
  teachers: [{ id: "t1", name: "Sara Kumari", department: "Computer Science" }],
  sections: [{ id: "s1", name: "BCA 1 A", program: "BCA", year: 1 }],
  rooms: [{ id: "r1", name: "Lab 2", kind: "lab" }],
  subjects: [{ id: "x1", name: "Data Structures", code: "BCA201" }],
});

describe("office search lists only what this sign-in may open", () => {
  it("a full office sees pages, teachers, classes, rooms and subjects", () => {
    const all = NAV.flatMap((g) => g.items.map((i) => i.route));
    const groups = new Set(officeItems(data(all)).map((h) => h.group));
    expect([...groups]).toEqual(["Pages", "Teachers", "Classes", "Rooms", "Subjects"]);
  });
  it("a page the role cannot open is never listed", () => {
    const items = officeItems(data(["overview", "myweek"]));
    expect(items.map((h) => h.id)).toEqual(["page:overview", "page:myweek"]);
    expect(items.some((h) => h.id === "page:users" || h.id === "page:students")).toBe(false);
  });
  it("no teachers list without the Teachers page", () => {
    expect(officeItems(data(["overview"])).some((h) => h.group === "Teachers")).toBe(false);
  });
  it("finds the student list and the classroom pages by the words people use", () => {
    const items = officeItems(data(["students", "sections", "rooms", "classes"]));
    expect(rank(items, "student list")[0].id).toBe("page:students");
    expect(rank(items, "classroom").map((h) => h.id)).toContain("page:sections");
    expect(rank(items, "classroom").map((h) => h.id)).toContain("page:rooms");
  });
  it("every page has other words to be found by", () => {
    for (const r of NAV.flatMap((g) => g.items.map((i) => i.route))) expect(PAGE_WORDS[r]?.length, r).toBeGreaterThan(0);
  });
});

describe("a picked row opens only what this sign-in may open", () => {
  it("opens pages, cards and class timetables", () => {
    const all: Route[] = ["students", "teachers", "classes", "rooms", "subjects"];
    expect(opensFor("page:students", all)).toEqual({ kind: "page", route: "students" });
    expect(opensFor("teacher:t1", all)).toEqual({ kind: "thing", thing: { kind: "teacher", id: "t1" } });
    expect(opensFor("student:p9", all)).toEqual({ kind: "thing", thing: { kind: "student", id: "p9" } });
    expect(opensFor("class:s1", all)).toEqual({ kind: "page", route: "classes", focus: { section: "s1" } });
  });
  it("refuses a page, a student or a teacher the role cannot open", () => {
    expect(opensFor("page:users", ["overview"])).toBeNull();
    expect(opensFor("student:p9", ["overview"])).toBeNull();
    expect(opensFor("teacher:t1", ["overview"])).toBeNull();
    expect(opensFor("class:s1", ["overview"])).toBeNull();
    expect(opensFor("nonsense", ["overview"])).toBeNull();
    expect(opensFor("page:", ["overview"])).toBeNull();
  });
  it("a student row shows roll no. and class", () => {
    expect(studentHit({ id: "p", name: "Asha", rollNo: "26BCA235", className: "BCA 1 A" }))
      .toEqual({ id: "student:p", label: "Asha", sub: "26BCA235 · BCA 1 A", group: "Students" });
  });
});
