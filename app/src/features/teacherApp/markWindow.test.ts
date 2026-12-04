import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { AWAY_TEXT, EARLY_MINUTES, SCAN_LATE_MINUTES, markWindow } from "./markWindow";

const at = (hhmm: string, day = "2026-11-23") => new Date(`${day}T${hhmm}:00`);

describe("markWindow", () => {
  it("is switched off until five minutes before the class", () => {
    expect(markWindow(at("08:50"), "2026-11-23", "09:00", "10:00", true)).toEqual({ state: "soon", label: "Opens at 08:55" });
  });
  it("opens five minutes before", () => {
    expect(markWindow(at("08:55"), "2026-11-23", "09:00", "10:00", true).state).toBe("open");
    expect(markWindow(at("10:09"), "2026-11-23", "09:00", "10:00", true).state).toBe("open");
  });
  it("scanning closes ten minutes after the end", () => {
    expect(markWindow(at("10:10"), "2026-11-23", "09:00", "10:00", true)).toEqual({ state: "closed", label: "Closed at 10:10" });
  });
  it("goes by the date on other days", () => {
    expect(markWindow(at("23:00"), "2026-11-24", "09:00", "10:00", true).state).toBe("soon");
    expect(markWindow(at("07:00"), "2026-11-22", "09:00", "10:00", true).state).toBe("closed");
  });
  it("is hidden for a class that is not the teacher's own", () => {
    expect(markWindow(at("09:30"), "2026-11-23", "09:00", "10:00", false)).toEqual({ state: "hidden", label: "" });
  });
  it("uses the same minutes as the server (classAttendance.ts)", () => {
    const src = readFileSync(new URL("../../../../backend/src/services/classAttendance.ts", import.meta.url), "utf8");
    expect(src).toContain(`const EARLY_MINUTES = ${EARLY_MINUTES};`);
    expect(src).toContain(`const SCAN_LATE_MINUTES = ${SCAN_LATE_MINUTES};`);
  });
  it("says why a teacher who is not in cannot take a class, in the server's own words", () => {
    const src = readFileSync(new URL("../../../../backend/src/services/classAttendance.ts", import.meta.url), "utf8");
    for (const [code, text] of Object.entries(AWAY_TEXT)) expect(src).toContain(`${code}: ${JSON.stringify(text)}`);
  });
});
