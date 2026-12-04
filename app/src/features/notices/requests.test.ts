import { describe, expect, it } from "vitest";
import { answeredText, askableFields, emptyRequest, missingRows, payload, percent, requestPowers, requestProblem, answersReachable, statusOf } from "./requests";
import type { StudentField } from "../../data/api/studentFields";

const TODAY = "2026-11-19";
const ok = { ...emptyRequest(), fieldId: "f1", note: "Needed for the scholarship list", classIds: ["c1"] };
const f = (id: string, over: Partial<StudentField> = {}) => ({ id, label: id, kind: "TEXT", private: false, archived: false, ...over }) as StudentField;

describe("office requests", () => {
  it("says what is missing, in order", () => {
    expect(requestProblem(emptyRequest(), TODAY)).toMatch(/Pick what/);
    expect(requestProblem({ ...ok, note: " " }, TODAY)).toMatch(/Say why/);
    expect(requestProblem({ ...ok, classIds: [] }, TODAY)).toMatch(/Choose who/);
    expect(requestProblem({ ...ok, until: "2026-11-18" }, TODAY)).toMatch(/past/);
    expect(requestProblem({ ...ok, until: "2028-01-01" }, TODAY)).toMatch(/a year/);
    expect(requestProblem(ok, TODAY)).toBeNull();
    expect(requestProblem({ ...ok, classIds: [], everyone: true }, TODAY)).toBeNull();
  });
  it("sends everyone alone, or the chosen groups, never both", () => {
    expect(payload({ ...ok, everyone: true, streamIds: ["s"] })).toMatchObject({ everyone: true, streams: [], classes: [] });
    expect(payload(ok)).toMatchObject({ everyone: false, classes: ["c1"], until: null });
  });
  it("offers only fields that can be asked: no clubs, archived, or private ones without the contacts power", () => {
    const all = [f("a"), f("b", { kind: "MEMBERSHIP" }), f("c", { archived: true }), f("d", { private: true })];
    expect(askableFields(all, false).map((x) => x.id)).toEqual(["a"]);
    expect(askableFields(all, true).map((x) => x.id)).toEqual(["a", "d"]);
  });
  it("words progress, hiding a count that is not for this reader", () => {
    expect(answeredText({ asked: 40, answered: 12 })).toBe("12 of 40 answered");
    expect(answeredText({ asked: 40, answered: null })).toBe("40 asked");
    expect(percent(null, 40)).toBe(0);
    expect(percent(10, 40)).toBe(25);
    expect(statusOf({ open: true, closedAt: null })).toBe("Open");
    expect(statusOf({ open: false, closedAt: "x" })).toBe("Closed");
    expect(statusOf({ open: false, closedAt: null })).toBe("Ended");
  });
  it("controls follow permissions", () => {
    expect(requestPowers(["notices.manage"])).toEqual({ ask: true, makeField: false, seePrivate: false });
    expect(requestPowers(["students.settings", "students.contacts"])).toEqual({ ask: false, makeField: true, seePrivate: true });
    expect(requestPowers(null).ask).toBe(false);
  });
  it("See answers only for someone who may open Students, and see the field if it is private", () => {
    expect(answersReachable({ private: false }, false, ["students", "notices"])).toBe(true);
    expect(answersReachable({ private: true }, false, ["students"])).toBe(false);
    expect(answersReachable({ private: true }, true, ["students"])).toBe(true);
    expect(answersReachable({ private: false }, true, ["notices"])).toBe(false);
  });
  it("pages the not-answered list: the last row carries the next start, empty at the end", () => {
    const rows = [{ name: "A", rollNo: "1", className: "X" }, { name: "B", rollNo: "2", className: "X" }];
    expect(missingRows("r", rows, "s|2").map((r) => r.cursor)).toEqual([undefined, "s|2"]);
    expect(missingRows("r", rows, null).at(-1)?.cursor).toBe("");
    expect(missingRows("r", rows, null)[0].id).toBe("r:1");
  });
});

describe("must answer choice", () => {
  it("is off by default and goes to the server as asked", () => {
    expect(emptyRequest().mandatory).toBe(false);
    expect(payload({ ...ok, mandatory: true })).toMatchObject({ mandatory: true });
    expect(payload(ok)).toMatchObject({ mandatory: false });
  });
});
