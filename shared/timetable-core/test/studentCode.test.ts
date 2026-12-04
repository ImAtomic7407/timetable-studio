import { describe, it, expect } from "vitest";
import { studentCode, rollFromStudentCode, STUDENT_CODE_LENGTH } from "../src";

describe("student QR code", () => {
  it("reads back every roll number it makes", () => {
    const rolls: string[] = [];
    for (const yy of ["24", "25", "26", "27"]) {
      for (const stream of ["BCA", "BCOM", "BSC", "BBA", "BAJMC", "MSCDS1"]) {
        for (const serial of [1, 9, 10, 99, 100, 235, 999, 1000, 9999, 99999]) rolls.push(`${yy}${stream}${String(serial).padStart(3, "0")}`);
      }
    }
    for (const r of rolls) {
      const code = studentCode(r);
      expect(code).toHaveLength(STUDENT_CODE_LENGTH);
      expect(code).toMatch(/^[0-9A-Z]{18}$/);
      expect(rollFromStudentCode(code)).toBe(r);
    }
    expect(new Set(rolls.map(studentCode)).size).toBe(rolls.length);
  });

  it("is always the same for a student", () => {
    expect(studentCode("26BCA235")).toBe(studentCode("26bca235"));
    expect(studentCode("26BCA235")).toBe(studentCode("26BCA235"));
  });

  it("does not show the roll number, and neighbours look unrelated", () => {
    const a = studentCode("26BCA235");
    const b = studentCode("26BCA236");
    expect(a).not.toContain("BCA");
    expect(a).not.toContain("235");
    let same = 0;
    for (let i = 0; i < a.length; i++) if (a[i] === b[i]) same++;
    expect(same).toBeLessThan(6);
  });

  it("forgives lower case, spaces and dashes", () => {
    const code = studentCode("26BCA235");
    const typed = `${code.slice(0, 6)}-${code.slice(6, 12)} ${code.slice(12)}`.toLowerCase();
    expect(rollFromStudentCode(typed)).toBe("26BCA235");
  });

  it("refuses anything that is not a student code", () => {
    const code = studentCode("26BCA235");
    expect(rollFromStudentCode("")).toBeNull();
    expect(rollFromStudentCode("26BCA235")).toBeNull();
    expect(rollFromStudentCode("CTS1:abc.def")).toBeNull();
    expect(rollFromStudentCode(code.slice(0, 17))).toBeNull();
    // Any one character misread is caught.
    for (let i = 0; i < code.length; i++) {
      const other = code[i] === "A" ? "B" : "A";
      expect(rollFromStudentCode(code.slice(0, i) + other + code.slice(i + 1))).toBeNull();
    }
  });

  it("refuses to make a code from something that is not a roll number", () => {
    expect(() => studentCode("")).toThrow();
    expect(() => studentCode("26-BCA-235")).toThrow();
    expect(() => studentCode("26BCA2351234567")).toThrow();
  });
});
