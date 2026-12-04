import { describe, expect, it } from "vitest";
import { columnLabels, isLongValue, shouldStack, STACK_MAX_COLUMNS } from "./stackTables";

const cols = (n: number) => Array.from({ length: n }, (_, i) => `Col ${i + 1}`);

describe("phone table cards", () => {
  it("turns an office table into cards", () => {
    expect(shouldStack(["data"], cols(3))).toBe(true);
    expect(shouldStack(["data"], cols(STACK_MAX_COLUMNS))).toBe(true);
  });

  it("counts the Teachers and Saved timetables lists, buttons column included", () => {
    expect(shouldStack(["data"], ["Name", "Department", "Email", "Per day", "Per week", "Load now", ""])).toBe(true);
    expect(shouldStack(["data"], ["Name", "Stage", "Grid from", "Setup from", "Filled", "By", "Updated", ""])).toBe(true);
  });

  it("keeps very wide tables scrolling sideways", () => {
    expect(shouldStack(["data"], cols(STACK_MAX_COLUMNS + 1))).toBe(false);
  });

  it("keeps a week grid as a grid", () => {
    expect(shouldStack(["data"], ["Period", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"])).toBe(false);
    expect(shouldStack(["data"], ["", "Mon", "Tue", "Wed", "Thu", "Fri"])).toBe(false);
  });

  it("leaves tables with their own phone layout alone", () => {
    expect(shouldStack(["data", "students-table"], cols(4))).toBe(false);
    expect(shouldStack(["data", "week"], cols(4))).toBe(false);
    expect(shouldStack(["data", "stacked", "users-table"], cols(4))).toBe(false);
  });

  it("ignores tables that are not office data tables, and one-column lists", () => {
    expect(shouldStack(["tt"], cols(3))).toBe(false);
    expect(shouldStack(["data"], cols(1))).toBe(false);
  });

  it("gives a long unbroken value (an email) the whole card width, not a mid-word break", () => {
    expect(isLongValue("mohan@college.edu")).toBe(true);
    expect(isLongValue("Computer Science")).toBe(false);
    expect(isLongValue(" 24 ")).toBe(false);
    expect(isLongValue("Semester I-Draft, changed by Developer")).toBe(false);
  });

  it("spreads a heading over the columns it spans and tidies spaces", () => {
    expect(columnLabels([{ text: " Name ", span: 1 }, { text: "Week\n load", span: 2 }, { text: "", span: 1 }]))
      .toEqual(["Name", "Week load", "Week load", ""]);
  });
});
