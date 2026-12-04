import { describe, expect, it } from "vitest";
import type { Route } from "../store/store";
import { MODE_NAV, PINNED, afterRoute, onSide, readSaved, switchSide, type NavState } from "./navMode";
import { ROLE_ROUTES } from "./nav";

const all = () => true;

describe("sidebar sides", () => {
  it("every office page is on at least one side, settings on neither", () => {
    for (const r of ROLE_ROUTES.dev) {
      if (r === PINNED) expect(onSide("timetable", r) || onSide("manage", r)).toBe(false);
      else expect(onSide("timetable", r) || onSide("manage", r), r).toBe(true);
    }
  });

  it("shared pages sit on both sides", () => {
    for (const r of ["overview", "teachers", "reports"] as Route[]) {
      expect(onSide("timetable", r) && onSide("manage", r), r).toBe(true);
    }
    const count = (m: "timetable" | "manage") => MODE_NAV[m].flatMap((g) => g.items).length;
    expect(count("timetable")).toBe(15);
    expect(count("manage")).toBe(18); // + Words, Notifications, Library desk
    expect(onSide("manage", "library") && !onSide("timetable", "library")).toBe(true);
  });

  it("opening a page from elsewhere follows it to its side and remembers it", () => {
    let s: NavState = { mode: "timetable", last: { timetable: "editor" } };
    s = afterRoute(s, "students");
    expect(s).toEqual({ mode: "manage", last: { timetable: "editor", manage: "students" } });
    s = afterRoute(s, "teachers"); // on both sides: stay on this one
    expect(s.mode).toBe("manage");
    expect(afterRoute(s, PINNED)).toBe(s);
  });

  it("switching back lands where the person left off", () => {
    const s: NavState = { mode: "manage", last: { timetable: "rules", manage: "leave" } };
    expect(switchSide(s, "timetable", "leave", all).route).toBe("rules");
  });

  it("with nothing remembered, a shared page stays put, else the first page opens", () => {
    const s: NavState = { mode: "timetable", last: {} };
    expect(switchSide(s, "manage", "teachers", all).route).toBe("teachers");
    expect(switchSide(s, "manage", "editor", all).route).toBe("overview");
  });

  it("skips a remembered page this person may no longer open", () => {
    const s: NavState = { mode: "timetable", last: { manage: "users" } };
    const can = (r: Route) => r !== "users" && r !== "overview";
    expect(switchSide(s, "manage", "editor", can).route).toBe("attendance");
  });

  it("reads back a broken or stale saved choice safely", () => {
    expect(readSaved("{oops", "students").mode).toBe("manage");
    expect(readSaved(null, "editor").mode).toBe("timetable");
    const s = readSaved(JSON.stringify({ mode: "timetable", last: { timetable: "students", manage: "audit" } }), "rules");
    expect(s).toEqual({ mode: "timetable", last: { timetable: "rules", manage: "audit" } });
  });
});
