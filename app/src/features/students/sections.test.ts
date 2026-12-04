import { describe, expect, it } from "vitest";
import { activeSection, profileSections } from "./sections";

const all = { attendance: true, library: true, clubs: true };

describe("the parts of a student's page", () => {
  it("lists every part in reading order for a reader who may see them all", () => {
    expect(profileSections(all).map((s) => s.label)).toEqual(["Overview", "Attendance", "Library", "Details", "Clubs", "Classes"]);
  });
  it("leaves out attendance without attendance.records", () => {
    expect(profileSections({ ...all, attendance: false }).map((s) => s.id)).not.toContain("attendance");
  });
  it("leaves out library without library.desk or library.hours", () => {
    expect(profileSections({ ...all, library: false }).map((s) => s.id)).not.toContain("library");
  });
  it("leaves out clubs when the student is in none and asked for none", () => {
    expect(profileSections({ ...all, clubs: false }).map((s) => s.id)).toEqual(["overview", "attendance", "library", "details", "classes"]);
  });
});

describe("which part is in view", () => {
  const tops = [{ id: "overview", top: 0 }, { id: "attendance", top: 300 }, { id: "library", top: 300 }, { id: "details", top: 900 }, { id: "classes", top: 1400 }];
  it("is the first part before anything has scrolled", () => {
    expect(activeSection(tops, 0)).toBe("overview");
  });
  it("is the last part whose top has reached the bar", () => {
    expect(activeSection(tops, 299)).toBe("attendance"); // a pixel of slack for rounding
    expect(activeSection(tops, 1000)).toBe("details");
  });
  it("picks the earlier of two parts side by side", () => {
    expect(activeSection(tops, 500)).toBe("attendance");
  });
  it("is the last part at the very end, even when it is too short to reach the top", () => {
    expect(activeSection(tops, 1000, true)).toBe("classes");
  });
  it("is nothing when there are no parts", () => {
    expect(activeSection([], 50)).toBe("");
  });
});
