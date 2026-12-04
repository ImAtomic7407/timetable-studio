import { describe, expect, it } from "vitest";
import { columnName, makeXlsx, sheetName, sheetXml } from "./xlsx";
import {
  addDays, arrivalText, byRollNo, classesFor, fileFor, isShort, percent, percentLines, percentSheets, percentText, presetRange, rangeProblem,
  registerListSheets, registerSheets, spanDays, splitRegister, streamsOf, teacherRangeSheets,
  type ClassOption, type PercentQuery, type Register, type RegisterRow, type StudentPercentages,
} from "./records";

describe("the Excel file", () => {
  it("names columns past Z the way Excel does", () => {
    expect([0, 25, 26, 27, 51, 52, 701, 702].map(columnName)).toEqual(["A", "Z", "AA", "AB", "AZ", "BA", "ZZ", "AAA"]);
  });

  it("keeps a typed formula as plain words, and escapes what XML cannot hold", () => {
    const xml = sheetXml([["Name"], ["=HYPERLINK(\"http://x\")"], ["A & B <C>"], ["bell\u0007"], [12]]);
    expect(xml).not.toContain("<f>");
    expect(xml).toContain('t="inlineStr"');
    expect(xml).toContain("=HYPERLINK(&quot;http://x&quot;)");
    expect(xml).toContain("A &amp; B &lt;C&gt;");
    expect(xml).not.toContain("\u0007");
    expect(xml).toContain('<c r="A5"><v>12</v></c>');
    // Heading in bold and frozen.
    expect(xml).toContain('<c r="A1" t="inlineStr" s="1">');
    expect(xml).toContain('state="frozen"');
  });

  it("leaves empty cells and odd numbers out instead of writing junk", () => {
    const xml = sheetXml([["a", null, "", Number.NaN, Infinity, 3]]);
    expect(xml).not.toContain("NaN");
    expect(xml).not.toContain("Infinity");
    expect(xml).toContain('<c r="F1" s="1"><v>3</v></c>');
  });

  it("gives every sheet a name Excel accepts, never the same twice", () => {
    const taken = new Set<string>();
    expect(sheetName("BCA 1st sem · A [x]: *?/\\", taken)).toBe("BCA 1st sem · A  x");
    expect(sheetName("", taken)).toBe("Sheet");
    expect(sheetName("sheet", taken)).toBe("sheet 2");
    const long = "A very long class name that runs on and on";
    const a = sheetName(long, taken);
    const b = sheetName(long, taken);
    expect(a.length).toBeLessThanOrEqual(31);
    expect(b.length).toBeLessThanOrEqual(31);
    expect(a).not.toBe(b);
  });

  it("packs a workbook with every part Excel looks for", () => {
    const text = new TextDecoder().decode(makeXlsx([{ name: "One", rows: [["x"]] }, { name: "One", rows: [[1]] }], new Date(2026, 9, 14)));
    for (const part of ["[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml"]) {
      expect(text).toContain(part);
    }
    expect(text).toContain('<sheet name="One" sheetId="1"');
    expect(text).toContain('<sheet name="One 2" sheetId="2"');
  });
});

describe("days to look at", () => {
  const wed = new Date(2026, 9, 14, 11, 0); // Wednesday 14 Oct 2026

  it("offers today, this week from Monday, this month and the last 30 days", () => {
    expect(presetRange("today", wed)).toEqual({ from: "2026-10-14", to: "2026-10-14" });
    expect(presetRange("week", wed)).toEqual({ from: "2026-10-12", to: "2026-10-14" });
    // Overall: as far back as the server answers for, 200 days with today.
    const all = presetRange("overall", wed);
    expect(all.to).toBe("2026-10-14");
    expect(spanDays(all.from, all.to)).toBe(200);
    expect(rangeProblem(all.from, all.to, 200)).toBeNull();
    expect(rangeProblem(all.from, all.to, 62)).not.toBeNull();
    expect(presetRange("week", new Date(2026, 9, 18))).toEqual({ from: "2026-10-12", to: "2026-10-18" }); // a Sunday
    expect(presetRange("month", wed)).toEqual({ from: "2026-10-01", to: "2026-10-14" });
    expect(presetRange("last30", wed)).toEqual({ from: "2026-09-15", to: "2026-10-14" });
    expect(spanDays("2026-09-15", "2026-10-14")).toBe(30);
  });

  it("crosses months and years", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("says what is wrong with a range before asking the server", () => {
    expect(rangeProblem("2026-10-01", "2026-10-14", 62)).toBeNull();
    expect(rangeProblem("", "2026-10-14", 62)).toBe("Pick both days.");
    expect(rangeProblem("2026-10-14", "2026-10-01", 62)).toBe("The first day comes after the last.");
    expect(rangeProblem("2026-07-01", "2026-10-14", 62)).toBe("Pick at most 62 days at a time.");
  });
});

describe("numbers and lists", () => {
  it("rounds percentages, and calls under 75% short", () => {
    expect(percent(2, 3)).toBe(67);
    expect(percent(0, 0)).toBeNull();
    expect(percentText(0, 0)).toBe("–");
    expect(percentText(3, 4)).toBe("75%");
    expect(isShort(3, 4)).toBe(false);
    expect(isShort(2, 3)).toBe(true);
    expect(isShort(0, 0)).toBe(false);
  });

  it("splits a register into present and absent, each by roll no.", () => {
    const s = (rollNo: string, present: boolean) => ({ rollNo, name: rollNo, present, how: null, markedAt: null });
    const { present, absent } = splitRegister([s("26BCA003", true), s("26BCA001", false), s("26BCA002", true)]);
    expect(present.map((x) => x.rollNo)).toEqual(["26BCA002", "26BCA003"]);
    expect(absent.map((x) => x.rollNo)).toEqual(["26BCA001"]);
  });

  it("shows minutes late only when the teacher was late", () => {
    const at = new Date(2026, 9, 14, 9, 12).toISOString();
    expect(arrivalText({ status: "late", arrivedAt: at, minutesLate: 12 })).toBe("09:12, 12 min late");
    expect(arrivalText({ status: "on_time", arrivedAt: at, minutesLate: 0 })).toBe("09:12");
    expect(arrivalText({ status: "not_in", arrivedAt: null, minutesLate: 0 })).toBe("");
  });

  it("narrows the class list by stream", () => {
    const c = (sectionId: string, streamCode: string): ClassOption => ({ sectionId, streamCode, year: 1, label: "A", className: sectionId });
    const all = [c("a", "BCA"), c("b", "BCA-DS"), c("d", "BCA")];
    expect(streamsOf(all)).toEqual(["BCA", "BCA-DS"]);
    expect(classesFor(all, "BCA").map((x) => x.sectionId)).toEqual(["a", "d"]);
    expect(classesFor(all, "")).toHaveLength(3);
  });
});

describe("what goes into each Excel file", () => {
  const row: RegisterRow = {
    id: "r1", date: "2026-10-12", period: 1, startsAt: "09:00", endsAt: "09:50", sectionId: "s", className: "BCA 1st sem · A",
    streamCode: "BCA", subjectName: "Programming in C", teacherName: "Ms. Sara", present: 1, total: 2, offline: false,
  };

  it("lists registers with counts as numbers, so Excel can add them up", () => {
    const [sheet] = registerListSheets([row]);
    expect(sheet.rows[1]).toEqual(["2026-10-12", "09:00–09:50", "BCA", "BCA 1st sem · A", "Programming in C", "Ms. Sara", 1, 2, 50, ""]);
  });

  it("says which registers were marked offline, for the office", () => {
    const [sheet] = registerListSheets([row, { ...row, id: "r2", offline: true }]);
    expect(sheet.rows[0].at(-1)).toBe("Marked offline");
    expect(sheet.rows.slice(1).map((x) => x.at(-1))).toEqual(["", "Yes"]);
    const reg: Register = { ...row, offline: true, students: [] };
    expect(registerSheets(reg)[1].rows).toContainEqual(["Marked offline", "Yes", ""]);
    expect(registerSheets({ ...reg, offline: false })[1].rows).toContainEqual(["Marked offline", "No", ""]);
  });

  it("puts one register on its own sheet, with roll no. and name only", () => {
    const reg: Register = { ...row, students: [
      { rollNo: "26BCA002", name: "Bina Das", present: false, how: null, markedAt: null },
      { rollNo: "26BCA001", name: "Asha Kumari", present: true, how: "scan", markedAt: new Date(2026, 9, 12, 9, 4).toISOString() },
    ] };
    const [list, about] = registerSheets(reg);
    expect(list.rows).toEqual([
      ["Roll no.", "Name", "Present", "How marked", "Marked at"],
      ["26BCA001", "Asha Kumari", "Yes", "Scanned", "09:04"],
      ["26BCA002", "Bina Das", "No", "", ""],
    ]);
    expect(about.rows).toContainEqual(["Absent", 1, ""]);
  });

  it("gives each subject an attended and a held column for one class, blanks where a student had none", () => {
    const one: StudentPercentages = { ...pct, sectionId: "s1", stream: null };
    const [sheet] = percentSheets(one, percentLines(one, everyone), "BCA 1st sem · A");
    expect(sheet.name).toBe("BCA 1st sem · A");
    expect(sheet.rows[0]).toEqual(["Roll no.", "Name", "Status", "C attended", "C held", "Maths attended", "Maths held", "Attended", "Held", "Percent"]);
    expect(sheet.rows[1]).toEqual(["26BCA001", "Asha", "Current", 2, 2, 1, 2, 3, 4, 75]);
    expect(sheet.rows[2]).toEqual(["26BCA002", "Bina", "Left", null, null, 1, 4, 1, 4, 25]);
  });

  it("shows the class instead of subjects across classes, and one subject's counts when one is picked", () => {
    const q = { ...everyone, subject: "Maths" };
    const [sheet] = percentSheets(pct, percentLines(pct, q), "BCA", "Maths");
    expect(sheet.rows[0]).toEqual(["Roll no.", "Name", "Status", "Class", "Maths attended", "Maths held", "Maths percent"]);
    expect(sheet.rows.slice(1).map((r) => r[0])).toEqual(["26BCA001", "26BCA002", "26BCA101"]);
    expect(sheet.rows[2]).toEqual(["26BCA002", "Bina", "Left", "BCA 1 A", 1, 4, 25]);
  });

  it("says on an About sheet what the saved list is: dates, who, subject, filters and when", () => {
    const lines = percentLines(pct, { ...everyone, under: 80, find: "a" });
    const [, about] = percentSheets(pct, lines, "BCA", "", { under: 80, find: " a ", on: new Date(2026, 10, 19, 13, 2) });
    expect(about.name).toBe("About");
    expect(about.rows).toEqual([
      ["What", "Value"], ["Classes from", "2026-10-01"], ["Classes to", "2026-10-14"], ["Who", "BCA"],
      ["Subject", "All subjects"], ["Only students under", "80%"], ["Found by", "a"],
      ["Students on the list", lines.length], ["Saved on", "2026-11-19 13:02"],
    ]);
    const [, plain] = percentSheets(pct, [], "BCA", "Maths", { on: new Date(2026, 10, 19, 9, 5) });
    expect(plain.rows).toContainEqual(["Only students under", "Everyone"]);
    expect(plain.rows.some((r) => r[0] === "Found by")).toBe(false);
  });

  it("puts roll numbers in number order, not letter order", () => {
    expect(["26BCA10", "26BCA9", "26BCA100", "25BCA500"].sort(byRollNo)).toEqual(["25BCA500", "26BCA9", "26BCA10", "26BCA100"]);
  });

  it("has a summary and a day-by-day sheet for teachers", () => {
    const sheets = teacherRangeSheets({ from: "a", to: "b", teachers: [
      { key: "k", name: "Ms. Sara", days: 2, on_time: 1, late: 0, half_day: 0, on_leave: 0, not_in: 1, minutesLate: 0 },
    ], lines: [{ date: "2026-10-12", key: "k", name: "Ms. Sara", status: "not_in", arrivedAt: null, minutesLate: 0, method: null }] });
    expect(sheets.map((s) => s.name)).toEqual(["Summary", "Day by day"]);
    expect(sheets[1].rows[1]).toEqual(["2026-10-12", "Ms. Sara", "Not in", "", null, ""]);
  });

  it("names the file after what it holds", () => {
    expect(fileFor("Class registers", "2026-10-01", "2026-10-14")).toBe("Class registers 2026-10-01 to 2026-10-14");
    expect(fileFor("Teacher attendance", "2026-10-14", "2026-10-14")).toBe("Teacher attendance 2026-10-14");
  });
});

const pct: StudentPercentages = {
  from: "2026-10-01", to: "2026-10-14", sectionId: null, stream: "BCA", subjects: ["C", "Maths"],
  students: [
    { studentId: "a", rollNo: "26BCA001", name: "Asha", sectionId: "s1", className: "BCA 1 A", attended: 3, held: 4, status: "ACTIVE",
      bySubject: [{ subject: 0, attended: 2, held: 2 }, { subject: 1, attended: 1, held: 2 }] },
    { studentId: "b", rollNo: "26BCA002", name: "Bina", sectionId: "s1", className: "BCA 1 A", attended: 1, held: 4, status: "LEFT",
      bySubject: [{ subject: 1, attended: 1, held: 4 }] },
    { studentId: "c", rollNo: "26BCA101", name: "Charu", sectionId: "s2", className: "BCA 1 B", attended: 4, held: 4, status: "ACTIVE",
      bySubject: [{ subject: 0, attended: 2, held: 2 }, { subject: 1, attended: 2, held: 2 }] },
    { studentId: "d", rollNo: "26BCA102", name: "Dev", sectionId: "s2", className: "BCA 1 B", attended: 0, held: 0, status: "ACTIVE", bySubject: [] },
  ],
};
const everyone: PercentQuery = { find: "", subject: "", under: null, sort: "roll", desc: false };
const rolls = (q: Partial<PercentQuery>) => percentLines(pct, { ...everyone, ...q }).map((l) => l.row.rollNo);

describe("each student's attendance list", () => {
  it("keeps only those under the percent, and never someone with nothing held", () => {
    expect(rolls({ under: 75 })).toEqual(["26BCA002"]);
    expect(rolls({ under: 76 })).toEqual(["26BCA001", "26BCA002"]);
    expect(rolls({ under: 101 })).not.toContain("26BCA102");
  });

  it("judges by one subject when one is picked, leaving out those who did not have it", () => {
    expect(rolls({ subject: "C" })).toEqual(["26BCA001", "26BCA101"]);
    // Asha is 75% overall but 50% in Maths.
    expect(rolls({ subject: "Maths", under: 75 })).toEqual(["26BCA001", "26BCA002"]);
    const asha = percentLines(pct, { ...everyone, subject: "Maths" })[0];
    expect([asha.attended, asha.held]).toEqual([1, 2]);
  });

  it("finds by roll no. or part of a name", () => {
    expect(rolls({ find: "bin" })).toEqual(["26BCA002"]);
    expect(rolls({ find: "bca10" })).toEqual(["26BCA101", "26BCA102"]);
  });

  it("sorts by percent either way with nothing-held last, ties by roll no.", () => {
    expect(rolls({ sort: "percent" })).toEqual(["26BCA002", "26BCA001", "26BCA101", "26BCA102"]);
    expect(rolls({ sort: "percent", desc: true })).toEqual(["26BCA101", "26BCA001", "26BCA002", "26BCA102"]);
    expect(rolls({ sort: "class", desc: true })).toEqual(["26BCA101", "26BCA102", "26BCA001", "26BCA002"]);
    expect(rolls({ sort: "name", desc: true })[0]).toBe("26BCA102");
  });
});
