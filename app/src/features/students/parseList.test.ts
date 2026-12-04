import { describe, expect, it } from "vitest";
import { asLine, parseList } from "./parseList";
import { readRollNo } from "./rollNo";

describe("a pasted class list", () => {
  it("needs no roll number: name, stream, year and class letter", () => {
    const out = parseList("Name,Stream,Year,Class\nAsha Kumari,BCA,1,A\nRavi Singh\tBCOM\t2\tB");
    expect(out.problems).toEqual([]);
    expect(out.rows).toEqual([
      { name: "Asha Kumari", stream: "BCA", year: 1, section: "A" },
      { name: "Ravi Singh", stream: "BCOM", year: 2, section: "B" },
    ]);
  });

  it("takes the optional columns after the class letter", () => {
    const out = parseList("Asha Kumari, BCA, 1, A, 98765 43210, asha@example.com, 98765 43211, , O+");
    expect(out.rows).toEqual([{
      name: "Asha Kumari", stream: "BCA", year: 1, section: "A",
      phone: "98765 43210", email: "asha@example.com", fatherPhone: "98765 43211", bloodGroup: "O+",
    }]);
  });

  it("still takes a roll number at the start, for students who already have one", () => {
    const out = parseList("26BCA001,Asha Kumari,BCA,1,A\n26 bcom 002\tRavi Singh\tBCOM\t2\tB");
    expect(out.problems).toEqual([]);
    expect(out.rows.map((r) => [r.rollNo, r.name])).toEqual([["26BCA001", "Asha Kumari"], ["26BCOM002", "Ravi Singh"]]);
  });

  it("names the line that is wrong and keeps the rest", () => {
    const out = parseList("Asha,BCA,1,A\nRavi,BCA,seven,A\n,BCA,1,A\n\nOm,BCA,2,A\nPia,BCA,1");
    expect(out.rows.map((r) => r.name)).toEqual(["Asha", "Om"]);
    expect(out.problems.map((p) => p.line)).toEqual([2, 3, 6]);
  });

  it("writes a row back as a line", () => {
    const [row] = parseList("26BCA001, Asha, BCA, 1, A, 9876543210").rows;
    expect(asLine(row)).toBe("26BCA001, Asha, BCA, 1, A, 9876543210");
    expect(asLine({ name: "Ravi", stream: "BCA", year: 2, section: "B" })).toBe("Ravi, BCA, 2, B");
  });
});

describe("a roll number as it is read", () => {
  it("says what the parts mean", () => {
    expect(readRollNo("26bca235")).toEqual({
      kind: "ok", rollNo: "26BCA235", year: 2026, stream: "BCA", serial: 235, line: "Admitted 2026 · BCA · number 235",
    });
    expect(readRollNo("26-BCA-7")).toMatchObject({ kind: "ok", rollNo: "26BCA007", serial: 7 });
  });

  it("stays quiet when empty and helps when wrong", () => {
    expect(readRollNo("  ")).toEqual({ kind: "empty" });
    expect(readRollNo("BCA235")).toMatchObject({ kind: "bad" });
    expect(readRollNo("26BCA000")).toMatchObject({ kind: "bad" });
  });
});
