import { describe, expect, it } from "vitest";
import { accessSummary, listedNames, mayChangeTimetable, readOnlyNote } from "./editRights";
import { toAccess } from "../../data/domains/timetables/timetableMap";
import type { TimetableAccess } from "../../domain/types";

const access = (over: Partial<TimetableAccess> = {}): TimetableAccess => ({
  canEdit: false, canChoose: false, editAccess: "LISTED", editors: [{ id: "u1", name: "Rekha" }], ...over,
});

describe("who may change a draft", () => {
  it("closes a draft the server says this person may not change", () => {
    expect(mayChangeTimetable({ access: access() })).toBe(false);
    expect(mayChangeTimetable({ access: access({ canEdit: true }) })).toBe(true);
  });
  it("leaves the browser-only demo as it was", () => {
    expect(mayChangeTimetable({})).toBe(true);
    expect(mayChangeTimetable(null)).toBe(true);
  });
  it("reads anything the server sent wrong as closed, never as open", () => {
    expect(toAccess(undefined)).toBeUndefined();
    expect(toAccess("yes")).toMatchObject({ canEdit: false, canChoose: false });
    expect(toAccess({ canEdit: "true", canChoose: 1, editAccess: "WIDE", editors: [{ id: 3 }] }))
      .toEqual({ canEdit: false, canChoose: false, editAccess: "LISTED", editors: [] });
  });
});

describe("what a closed draft says", () => {
  it("names who may change it", () => {
    expect(readOnlyNote({ status: "draft", access: access() })).toContain("Only Rekha and the developer may change it");
    expect(readOnlyNote({ status: "draft", access: access({ editors: [] }) })).toContain("Only the developer may change it");
  });
  it("says nothing to someone who may change it, or on the published one", () => {
    expect(readOnlyNote({ status: "draft", access: access({ canEdit: true }) })).toBeNull();
    expect(readOnlyNote({ status: "published", access: access() })).toBeNull();
  });
  it("shortens a long list", () => {
    const editors = ["A", "B", "C", "D"].map((name, i) => ({ id: String(i), name }));
    expect(listedNames(access({ editors }))).toBe("A, B and 2 more");
  });
  it("sums up the choice in the window", () => {
    expect(accessSummary("OPEN", 3)).toContain("Anyone whose role");
    expect(accessSummary("LISTED", 0)).toBe("Only the developer can change this one.");
    expect(accessSummary("LISTED", 1)).toContain("1 person");
  });
});
