import { describe, expect, it } from "vitest";
import { mondayOf, monthOf, spans } from "../src/services/attendanceSpans.js";

describe("attendance week by week and month by month", () => {
  it("starts a week on Monday, Sunday included in the week before", () => {
    expect(mondayOf("2026-09-21")).toBe("2026-09-21");
    expect(mondayOf("2026-09-27")).toBe("2026-09-21");
    expect(mondayOf("2026-09-28")).toBe("2026-09-28");
    expect(mondayOf("2026-10-01")).toBe("2026-09-28");
  });

  it("knows each month's last day, leap years too", () => {
    expect(monthOf("2026-02-10")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(monthOf("2028-02-10")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(monthOf("2026-12-31")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });

  it("counts marks per span, newest first, leaving out spans with no class", () => {
    const marks = [
      { date: "2026-09-21", present: true },
      { date: "2026-09-27", present: false },
      { date: "2026-10-01", present: true },
      { date: "2026-08-03", present: false },
    ];
    expect(spans(marks, "week")).toEqual([
      { from: "2026-09-28", to: "2026-10-04", present: 1, total: 1 },
      { from: "2026-09-21", to: "2026-09-27", present: 1, total: 2 },
      { from: "2026-08-03", to: "2026-08-09", present: 0, total: 1 },
    ]);
    expect(spans(marks, "month")).toEqual([
      { from: "2026-10-01", to: "2026-10-31", present: 1, total: 1 },
      { from: "2026-09-01", to: "2026-09-30", present: 1, total: 2 },
      { from: "2026-08-01", to: "2026-08-31", present: 0, total: 1 },
    ]);
  });

  it("keeps only the newest spans", () => {
    const marks = Array.from({ length: 40 }, (_, i) => ({ date: `2026-${String(1 + Math.floor(i / 4)).padStart(2, "0")}-0${1 + (i % 4)}`, present: true }));
    expect(spans(marks, "month", 3).map((s) => s.from)).toEqual(["2026-10-01", "2026-09-01", "2026-08-01"]);
    expect(spans([], "week")).toEqual([]);
  });
});
