import { describe, expect, it } from "vitest";
import { depthOf, recent } from "./places";
import { samePlace, toRoute } from "./things";

const mark = (app: string, trail: number, n: number, over?: boolean) => ({ tts: { app, trail, n, p: "x", over } });

describe("trail of places", () => {
  it("counts the steps of the open app", () => {
    expect(depthOf(mark("office", 2, 3), "office", 2)).toBe(3);
    expect(depthOf(mark("office", 2, 0), "office", 2)).toBe(0);
  });

  it("never steps back into the previous person's pages (older trail)", () => {
    expect(depthOf(mark("office", 1, 4), "office", 2)).toBe(0);
  });

  it("ignores another app's steps", () => {
    expect(depthOf(mark("office", 2, 4), "teacher", 2)).toBe(0);
  });

  it("an app opened over another has one more step: back from its start closes it", () => {
    expect(depthOf(mark("student", 2, 0, true), "student", 2)).toBe(1);
    expect(depthOf(mark("student", 2, 2, true), "student", 2)).toBe(3);
  });

  it("reads anything else as nothing behind", () => {
    for (const s of [null, undefined, {}, { tts: { app: "office" } }, "x"]) expect(depthOf(s, "office", 1)).toBe(0);
  });

  it("keeps the latest pages, newest first, without repeats", () => {
    expect(recent(["a", "b", "c"], "c", 3)).toEqual(["c", "a", "b"]);
    expect(recent(["a", "b", "c"], "d", 3)).toEqual(["d", "a", "b"]);
  });

  it("an office place is the page, what narrows it and what is open over it", () => {
    expect(toRoute("students")).toEqual({ route: "students" });
    expect(samePlace({ route: "students", focus: { field: "f1" } }, toRoute("students", { field: "f1" }))).toBe(true);
    expect(samePlace({ route: "students" }, { route: "students", thing: { kind: "student", id: "s1" } })).toBe(false);
  });
});
