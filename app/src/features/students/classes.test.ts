import { describe, expect, it } from "vitest";
import {
  activeChips, classGroups, classLabel, filterCount, isNarrowed, joinedOptions, joinedYearFor, lettersFor, locate, matches, notInTimetable,
  phoneText, resultsLine, sectionOptions, sessionYear, shortDay, showingText, stateText, statusWord, streamOptions, streamTotals, todayIso,
  yearOptions, yearsFor, NO_FILTER,
} from "./classes";
import type { ClassLetter, ClassStream } from "../../data/api/students";

const L = (id: string, label: string, students: number, className: string | null = label, retired = false): ClassLetter =>
  ({ id, label, students, className, retired });

const catalogue: ClassStream[] = [
  { code: "BCOM", name: "B.Com", years: [{ year: 1, sections: [L("x1", "A", 60)] }] },
  { code: "BCA", name: "BCA", years: [
    { year: 1, sections: [L("a1", "A", 40), L("b1", "B", 30), L("c1", "C", 0)] },
    { year: 2, sections: [L("a2", "A", 25, null), L("d2", "D", 0, "D", true)] },
  ] },
];

const at = { streamCode: "BCA", year: 1, section: "B", admissionYear: 2026 };

describe("what each column heading offers", () => {
  it("lists each column once, sorted", () => {
    expect(streamOptions(catalogue)).toEqual(["BCA", "BCOM"]);
    expect(yearOptions(catalogue)).toEqual([1, 2]);
    expect(sectionOptions(catalogue)).toEqual(["A", "B", "C"]);
  });

  it("keeps a dropped class while students are still in it", () => {
    const kept: ClassStream[] = [{ code: "BCA", name: "BCA", years: [{ year: 1, sections: [L("d", "D", 3, "D", true)] }] }];
    expect(sectionOptions(kept)).toEqual(["D"]);
    expect(sectionOptions([{ ...kept[0], years: [{ year: 1, sections: [L("d", "D", 0, "D", true)] }] }])).toEqual([]);
  });

  it("offers the years joined and never loses the one chosen", () => {
    expect(joinedOptions([2026, 2024, 2025], null)).toEqual([2024, 2025, 2026]);
    expect(joinedOptions([2026, 2025], 2023)).toEqual([2023, 2025, 2026]);
    expect(joinedOptions([2026], 2026)).toEqual([2026]);
  });

  it("counts the columns that are narrowing the list", () => {
    expect(filterCount(NO_FILTER)).toBe(0);
    expect(filterCount({ stream: "BCA", year: 2, section: "", joined: 2025 })).toBe(3);
  });

  it("knows whether a changed student still belongs in the list", () => {
    expect(matches(at, NO_FILTER)).toBe(true);
    expect(matches(at, { stream: "BCA", year: 1, section: "B", joined: 2026 })).toBe(true);
    expect(matches(at, { ...NO_FILTER, section: "A" })).toBe(false);
    expect(matches(at, { ...NO_FILTER, joined: 2025 })).toBe(false);
    expect(matches(at, { ...NO_FILTER, stream: "BCOM" })).toBe(false);
  });
});

describe("classes in the add and change forms", () => {
  it("totals each stream", () => {
    expect(streamTotals(catalogue)).toEqual([{ code: "BCOM", name: "B.Com", count: 60 }, { code: "BCA", name: "BCA", count: 95 }]);
    expect(yearsFor(catalogue, "BCA")).toEqual([1, 2]);
  });

  it("offers only the letters that exist for that stream and year", () => {
    expect(lettersFor(catalogue, "BCA", 1).map((l) => l.label)).toEqual(["A", "B", "C"]);
    expect(lettersFor(catalogue, "BCOM", 1).map((l) => l.label)).toEqual(["A"]);
    expect(lettersFor(catalogue, "BCA", 3)).toEqual([]);
  });

  it("hides a class dropped from the timetable, except for the student still in it", () => {
    expect(lettersFor(catalogue, "BCA", 2).map((l) => l.label)).toEqual(["A"]);
    expect(lettersFor(catalogue, "BCA", 2, "d2").map((l) => l.label)).toEqual(["A", "D"]);
  });

  it("writes a class one way and finds where an id sits", () => {
    expect(classLabel("BCA", 1, "A")).toBe("BCA · year 1 · A");
    expect(locate(catalogue, "x1")).toEqual({ stream: "BCOM", year: 1, letter: "A" });
    expect(locate(catalogue, "nope")).toBeNull();
  });

  it("lists every class once, grouped by stream and year", () => {
    const groups = classGroups(catalogue);
    expect(groups.map((g) => g.label)).toEqual(["BCOM · year 1", "BCA · year 1", "BCA · year 2"]);
    expect(groups[2].options.map((o) => o.text)).toEqual(["BCA · year 2 · A", "BCA · year 2 · D (no longer in the timetable)"]);
  });
});

describe("the line above the table", () => {
  it("says how many students the filter finds, as counted by the server", () => {
    expect(resultsLine(null, false, "")).toBe("Finding students…");
    expect(resultsLine(655, false, "")).toBe("All 655 current students");
    expect(resultsLine(1, false, "")).toBe("All 1 current student");
    expect(resultsLine(55, true, "")).toBe("55 students");
    expect(resultsLine(2, true, "meera")).toBe("2 students matching “meera”");
    expect(resultsLine(0, true, "zz")).toBe("0 students matching “zz”");
  });

  it("knows when the list is narrowed", () => {
    expect(isNarrowed(NO_FILTER, "", "active")).toBe(false);
    expect(isNarrowed({ ...NO_FILTER, year: 2 }, "", "active")).toBe(true);
    expect(isNarrowed(NO_FILTER, "asha", "active")).toBe(true);
    expect(isNarrowed(NO_FILTER, "", "left")).toBe(true);
  });

  it("makes one chip for each narrowing, in heading order", () => {
    expect(activeChips(NO_FILTER, "active")).toEqual([]);
    expect(activeChips({ stream: "BCA", year: 2, section: "B", joined: 2025 }, "left").map((c) => c.text))
      .toEqual(["BCA", "Year 2", "Section B", "Joined 2025", "Left"]);
    expect(activeChips(NO_FILTER, "all").map((c) => c.text)).toEqual(["Current or not"]);
  });

  it("says how many of the found students are on screen", () => {
    expect(showingText(50, 312)).toBe("Showing 50 of 312");
    expect(showingText(312, 312)).toBe("");
    expect(showingText(0, 0)).toBe("");
    expect(showingText(50, null)).toBe("");
  });

  it("writes the status cell: empty for a current student, the day for the rest", () => {
    expect(stateText("ACTIVE", null, false)).toBe("");
    expect(stateText("ACTIVE", null, true)).toBe("Current");
    expect(stateText("LEFT", "2026-03-05", false)).toBe("Left · 5 Mar 2026");
    expect(stateText("PASSED_OUT", null, false)).toBe("Passed out");
    expect(shortDay("garbage")).toBe("garbage");
  });

  it("names the classes that are not in the published timetable", () => {
    expect(notInTimetable(catalogue)).toBe("Not in the published timetable yet: BCA · year 2 · A.");
    expect(notInTimetable([{ code: "BCA", name: "BCA", years: [{ year: 1, sections: [L("a", "A", 4)] }] }])).toBe("");
    expect(notInTimetable([{ code: "BCA", name: "BCA", years: [{ year: 1, sections: [L("a", "A", 4, null)] }] }]))
      .toBe("No class here is in the published timetable yet.");
  });
});

describe("the year joined", () => {
  it("starts the session in June", () => {
    expect(sessionYear("2026-10-07")).toBe(2026);
    expect(sessionYear("2026-06-01")).toBe(2026);
    expect(sessionYear("2027-03-15")).toBe(2026);
  });

  it("puts a second-year student a year earlier", () => {
    expect(joinedYearFor(2026, 1)).toBe(2026);
    expect(joinedYearFor(2026, 3)).toBe(2024);
  });

  it("writes a kept phone number the way it is read", () => {
    expect(phoneText("9876543210")).toBe("98765 43210");
    expect(phoneText(null)).toBe("");
    expect(phoneText("12345")).toBe("12345");
  });

  it("words a status and today's date", () => {
    expect(statusWord("PASSED_OUT")).toBe("Passed out");
    expect(todayIso(new Date(2026, 9, 7))).toBe("2026-10-07");
  });
});
