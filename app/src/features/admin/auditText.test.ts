import { describe, expect, it } from "vitest";
import { describe as words, stamp } from "./auditText";

describe("study material entries in plain words", () => {
  const detail = { title: "Unit 1", fileNames: ["a.pdf", "b.png", "c.pdf"], fileCount: 3, classNames: ["BCA 1st sem · A"] };
  it("a share of several files says how many and names them", () => {
    const t = words("material.create", detail);
    expect(t).toContain("shared 3 files");
    expect(t).toContain("a.pdf, b.png, c.pdf");
    expect(t).toContain("for BCA 1st sem · A");
  });
  it("one file is 'shared 1 file', and an older entry with a single file name reads as before", () => {
    expect(words("material.create", { title: "Unit 1", fileNames: ["a.pdf"], fileCount: 1 })).toContain("shared 1 file (a.pdf)");
    expect(words("material.create", { title: "Unit 1", fileName: "old.pdf", classNames: ["X"] })).toBe("“Unit 1” (old.pdf) for X");
  });
  it("a change or a delete names the files too", () => {
    expect(words("material.update", { ...detail, classNames: ["X"] })).toContain("3 files");
    expect(words("material.delete", detail)).toContain("a.pdf, b.png, c.pdf");
  });
});

describe("a time in plain words", () => {
  const now = new Date(2026, 9, 7, 12, 0);
  it("says day, month and the time, and leaves out this year", () => {
    expect(stamp(new Date(2026, 9, 7, 15, 25).toISOString(), now)).toBe("7 Oct · 3:25 pm");
    expect(stamp(new Date(2026, 0, 2, 0, 5).toISOString(), now)).toBe("2 Jan · 12:05 am");
    expect(stamp(new Date(2026, 5, 9, 12, 0).toISOString(), now)).toBe("9 Jun · 12:00 pm");
  });
  it("adds the year for another year, and says nothing for a bad time", () => {
    expect(stamp(new Date(2025, 11, 31, 9, 0).toISOString(), now)).toBe("31 Dec 2025 · 9:00 am");
    expect(stamp("not a time", now)).toBe("");
  });
});
