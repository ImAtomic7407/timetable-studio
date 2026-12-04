import { describe, expect, it } from "vitest";
import { AREAS, OWN, areaOn, routesFor, setAreaOn, setExtra, setTabLevel, tabLevel, levelsOf, extrasAt } from "./tabAccess";
import { NAV, ROLE_ROUTES } from "../shell/nav";

// The seeded roles' permissions, as the server holds them (backend/src/auth/permissions.ts).
const REGISTRAR = ["setup.read", "timetable.read", "attendance.mark", "leave.approve", "face.enrol", "signin.face", "material.view",
  "students.read", "students.contacts", "students.accounts", "students.memberships", "attendance.records", "notices.manage"];
const TEACHER = ["leave.request", "material.manage", "signin.face", "homework.post"];
const EVERYTHING = [...new Set([...AREAS.flatMap((a) => [...a.view, ...a.tabs.flatMap((t) => [...t.edit, ...(t.extras ?? []).map((e) => e.key)])]),
  ...OWN.map((o) => o.key), "logs.read", "signin.face"])];

const area = (id: string) => AREAS.find((a) => a.id === id)!;
const tab = (id: string, label: string) => area(id).tabs.find((t) => t.label.startsWith(label))!;
const sorted = (r: string[]) => [...r].sort();

describe("the tabs a role opens", () => {
  it("gives today's three roles exactly the tabs they had", () => {
    expect(sorted(routesFor(EVERYTHING, { teacher: false }))).toEqual(sorted(ROLE_ROUTES.dev));
    expect(sorted(routesFor(REGISTRAR, { teacher: false }))).toEqual(sorted(ROLE_ROUTES.registrar));
    expect(sorted(routesFor(TEACHER, { teacher: true }))).toEqual(sorted(ROLE_ROUTES.teacher));
  });
  it("opens the student QR codes only to those who give out cards", () => {
    // The codes are signed by the server and work like a card: seeing students is not enough.
    expect(routesFor(["students.read"], { teacher: false })).toContain("students");
    expect(routesFor(["students.read"], { teacher: false })).not.toContain("studentcodes");
    expect(routesFor(["students.read", "students.accounts"], { teacher: false })).toContain("studentcodes");
  });

  it("covers every tab of the sidebar, each in one place", () => {
    const own = ["myweek", "classes", "myleave", "logs", "settings"];
    const placed = AREAS.flatMap((a) => a.tabs.flatMap((t) => t.routes));
    expect(new Set(placed).size).toBe(placed.length);
    const sidebar = NAV.flatMap((g) => g.items.map((i) => i.route)).filter((r) => !own.includes(r));
    expect(sorted(placed)).toEqual(sorted(sidebar));
  });

  it("opens the notice board only to those who may post to it", () => {
    expect(routesFor(["notices.manage"], { teacher: false })).toContain("notices");
    // A teacher's own homework and class notices are in the teacher app, not this page.
    expect(routesFor(["homework.post"], { teacher: true })).not.toContain("notices");
    expect(routesFor(["timetable.read", "material.view"], { teacher: false })).not.toContain("notices");
  });

  it("opens the Words page only to those who may rewrite words", () => {
    expect(routesFor(["ui.text"], { teacher: false })).toContain("wording");
    expect(routesFor(REGISTRAR, { teacher: false })).not.toContain("wording");
    expect(routesFor([], { teacher: false })).not.toContain("wording");
  });

  it("opens Management › Notifications only to those who choose what the college sends", () => {
    expect(routesFor(["notifications.manage"], { teacher: false })).toContain("notifyctl");
    expect(routesFor(REGISTRAR, { teacher: false })).not.toContain("notifyctl");
    expect(routesFor(TEACHER, { teacher: true })).not.toContain("notifyctl");
    expect(tabLevel(area("notifyctl"), area("notifyctl").tabs[0], ["notifications.manage"])).toBe("edit");
  });

  it("opens the library desk only to those who run it; giving hours is a power on Students", () => {
    const LIBRARIAN = ["students.read", "library.desk", "library.hours"];
    expect(routesFor(["library.desk"], { teacher: false })).toContain("library");
    expect(routesFor(LIBRARIAN, { teacher: false })).toEqual(expect.arrayContaining(["library", "students"]));
    // Hours are given from a student's page: that power alone opens no desk.
    expect(routesFor(["students.read", "library.hours"], { teacher: false })).not.toContain("library");
    expect(routesFor(REGISTRAR, { teacher: false })).not.toContain("library");
    expect(extrasAt(tab("students", "Students"), "view").map((e) => e.key)).toContain("library.hours");
  });

  it("opens nothing but Settings for a role with no permissions", () => {
    expect(routesFor([], { teacher: false })).toEqual(["settings"]);
  });
});

describe("setting a tab's level", () => {
  it("view only opens the area and takes away that tab's editing and the extras that need it", () => {
    const keys = setTabLevel(["students.manage", "students.contacts", "students.settings"], area("students"), tab("students", "Students"), "view");
    expect(sorted(keys)).toEqual(["students.contacts", "students.read"]);
    expect(extrasAt(tab("students", "Students"), "view").map((e) => e.key)).toEqual(["students.contacts", "students.accounts", "students.memberships", "library.hours"]);
    expect(extrasAt(tab("timetable", "Saved"), "view")).toEqual([]);
    expect(tabLevel(area("students"), tab("students", "Students"), keys)).toBe("view");
  });

  it("can edit adds the tab's own key and leaves its neighbours alone", () => {
    const keys = setTabLevel([], area("setup"), tab("setup", "Rooms"), "edit");
    expect(sorted(keys)).toEqual(["rooms.write", "setup.read"]);
    expect(tabLevel(area("setup"), tab("setup", "Streams"), keys)).toBe("view");
  });

  it("no access on a shared area closes the whole area; other areas keep theirs", () => {
    const keys = setTabLevel([...REGISTRAR, "rooms.write"], area("setup"), tab("setup", "Rooms"), "none");
    expect(keys).not.toContain("setup.read");
    expect(keys).not.toContain("rooms.write");
    expect(areaOn(area("setup"), keys)).toBe(false);
    expect(keys).toContain("timetable.read");
  });

  it("a tab with nothing to only look at is either closed or can edit", () => {
    expect(levelsOf(area("leave"), tab("leave", "Leave"))).toEqual(["none", "edit"]);
    expect(levelsOf(area("audit"), tab("audit", "Audit"))).toEqual(["none", "view"]);
    const keys = setTabLevel(["attendance.mark", "face.enrol", "leave.approve"], area("attendance"), tab("attendance", "Teacher"), "none");
    expect(sorted(keys)).toEqual(["leave.approve"]);
  });

  it("switching an area on gives view only, and extras switch one at a time", () => {
    const on = setAreaOn([], area("timetable"), true);
    expect(area("timetable").tabs.map((t) => tabLevel(area("timetable"), t, on))).toEqual(["view", "view", "view", "view"]);
    expect(setExtra(on, "timetable.publish", true)).toContain("timetable.publish");
    expect(setExtra(["timetable.publish"], "timetable.publish", false)).toEqual([]);
  });
});
