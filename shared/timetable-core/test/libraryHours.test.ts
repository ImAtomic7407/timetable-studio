import { describe, it, expect } from "vitest";
import { monthsFrom, pace, dayTotal, monthOf, durationText, monthName, nextMonth } from "../src";

describe("library hours: months", () => {
  it("carries hours not done through two empty months", () => {
    const m = monthsFrom([{ month: "2026-09", minutes: 600 }], { "2026-09": 120 }, "2026-12");
    expect(m.map((x) => x.month)).toEqual(["2026-09", "2026-10", "2026-11", "2026-12"]);
    expect(m[0]).toEqual({ month: "2026-09", carried: 0, given: 600, owed: 600, done: 120, left: 480 });
    expect(m[1]).toMatchObject({ carried: 480, given: 0, owed: 480, done: 0, left: 480 });
    expect(m[3]).toMatchObject({ carried: 480, owed: 480, left: 480 });
  });

  it("extra time done is not kept as credit for next month", () => {
    const m = monthsFrom([{ month: "2026-11", minutes: 60 }, { month: "2026-12", minutes: 90 }], { "2026-11": 300 }, "2026-12");
    expect(m[0]).toMatchObject({ owed: 60, done: 300, left: 0 });
    expect(m[1]).toMatchObject({ carried: 0, given: 90, owed: 90, left: 90 });
  });

  it("taking hours back lowers what is owed, never below nothing", () => {
    const m = monthsFrom([
      { month: "2026-11", minutes: 120 },
      { month: "2026-12", minutes: 60 },
      { month: "2026-12", minutes: -300 },
    ], {}, "2026-12");
    expect(m[1]).toMatchObject({ carried: 120, given: -240, owed: 0, left: 0 });
  });

  it("adds grants of the same month and ignores time done before the first grant", () => {
    const m = monthsFrom([{ month: "2026-12", minutes: 30 }, { month: "2026-12", minutes: 60 }], { "2026-11": 500, "2026-12": 30 }, "2026-12");
    expect(m).toEqual([{ month: "2026-12", carried: 0, given: 90, owed: 90, done: 30, left: 60 }]);
  });

  it("is empty when no hours were ever given", () => {
    expect(monthsFrom([], { "2026-12": 60 }, "2026-12")).toEqual([]);
  });

  it("crosses a year end", () => {
    const m = monthsFrom([{ month: "2026-12", minutes: 30 }], {}, "2027-02");
    expect(m.map((x) => x.month)).toEqual(["2026-12", "2027-01", "2027-02"]);
  });

  it("names the month of a day", () => {
    expect(monthOf("2026-12-04")).toBe("2026-12");
  });
});

describe("library hours: pace", () => {
  it("counts the days left in the month without Sundays and rounds up to 5 minutes", () => {
    expect(pace(125, "2026-12-28")).toEqual({ daysLeft: 4, perDay: 35 });
  });

  it("skips Sundays, today included", () => {
    expect(pace(60, "2026-12-27")).toEqual({ daysLeft: 4, perDay: 15 });
    // Fri 4 Dec → 31 Dec: 28 days, 4 Sundays (6, 13, 20, 27) out.
    expect(pace(240, "2026-12-04").daysLeft).toBe(24);
  });

  it("asks for nothing when nothing is left", () => {
    expect(pace(0, "2026-12-28")).toEqual({ daysLeft: 4, perDay: 0 });
  });

  it("asks for all of it when no day is left", () => {
    // 31 Jan 2027 is a Sunday: no working day left.
    expect(pace(90, "2027-01-31")).toEqual({ daysLeft: 0, perDay: 90 });
  });
});

describe("library hours: one day", () => {
  const visits = [
    { state: "OUT", minutes: 40 },
    { state: "CANCELLED", minutes: 25 },
    { state: "NOT_SCANNED_OUT", minutes: null },
    { state: "IN", minutes: null },
    { state: "OUT", minutes: 15 },
  ];
  it("adds only finished visits", () => {
    expect(dayTotal(visits)).toBe(55);
  });
  it("uses the librarian's correction when there is one", () => {
    expect(dayTotal(visits, { minutes: 90 })).toBe(90);
    expect(dayTotal(visits, { minutes: 0 })).toBe(0);
  });
});

describe("library hours: words", () => {
  it("says a length of time in hours and minutes", () => {
    expect(durationText(95)).toBe("1 h 35 m");
    expect(durationText(30)).toBe("30 m");
    expect(durationText(120)).toBe("2 h");
    expect(durationText(0)).toBe("0 m");
    expect(durationText(-90)).toBe("1 h 30 m");
  });
  it("names a month and the one after it", () => {
    expect(monthName("2026-12")).toBe("December");
    expect(nextMonth("2026-12")).toBe("2027-01");
    expect(nextMonth("2026-03")).toBe("2026-04");
  });
});
