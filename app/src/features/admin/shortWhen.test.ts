import { describe, expect, it } from "vitest";
import { shortWhen } from "./shortWhen";

const now = new Date(2026, 11, 4, 12, 0);

describe("last sign-in on the staff list", () => {
  it("is short enough for one line: day, month and time, no seconds, no year this year", () => {
    const text = shortWhen(new Date(2026, 9, 9, 18, 41).toISOString(), now);
    expect(text).toMatch(/9 Oct/);
    expect(text).toMatch(/6:41/);
    expect(text).not.toMatch(/2026/);
    expect(text).not.toMatch(/:\d\d:\d\d/);
  });

  it("adds the year when it was another year", () => {
    expect(shortWhen(new Date(2025, 2, 1, 9, 5).toISOString(), now)).toMatch(/2025/);
  });
});
