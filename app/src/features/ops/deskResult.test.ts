import { describe, expect, it } from "vitest";
import { scanLine } from "./deskResult";
import type { ScanResult } from "./attendanceApi";

const at = "2026-09-21T03:35:00.000Z";
const result = (outcome: ScanResult["outcome"], extra: Partial<ScanResult> = {}): ScanResult => ({
  outcome, teacher: { key: "ms-sara", name: "Ms. Sara" }, status: "on_time", arrivedAt: at, minutesLate: 0, ...extra,
});

describe("the line the desk shows after a card or face", () => {
  it("says the developer's face was only a test and nothing was saved", () => {
    expect(scanLine(result("test"))).toBe("Recognised. Test only: nothing was saved.");
  });

  it("says when a teacher was already marked", () => {
    expect(scanLine(result("already"))).toMatch(/^Already marked at \d\d:\d\d$/);
  });

  it("says late and by how much for a new mark", () => {
    expect(scanLine(result("marked", { status: "late", minutesLate: 7 }))).toMatch(/^Late 7 min · \d\d:\d\d$/);
    expect(scanLine(result("marked"))).toMatch(/^On time · /);
  });
});
