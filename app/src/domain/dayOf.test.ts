import { describe, expect, it } from "vitest";
import { dayOf } from "./dayOf";

// A moment written by the server (UTC) belongs to the day on the reader's own clock.
// 01:08 in the night in India is still the day before in UTC: the first 10 letters say the wrong day.
describe("the day a moment falls on", () => {
  it("is the day on the local clock, also just after midnight", () => {
    const earlyMorning = new Date(2026, 10, 26, 1, 8).toISOString();
    expect(dayOf(earlyMorning)).toBe("2026-11-26");
  });
  it("is the same day late in the evening", () => {
    expect(dayOf(new Date(2026, 10, 26, 23, 50).toISOString())).toBe("2026-11-26");
  });
});
