import { readRollNo } from "./rollNo";
import type { StudentDetails } from "../../data/api/students";

/** The columns after the class letter, in the order a sheet has them. The address is left out: it has commas of its own. */
export const EXTRA_COLUMNS = ["phone", "email", "fatherPhone", "motherPhone", "bloodGroup", "fatherName"] as const satisfies readonly (keyof StudentDetails)[];

export type NewStudent = {
  /** Only when the student already has one (a list from before this system); otherwise the server makes it. */
  rollNo?: string;
  name: string;
  stream: string;
  year: number;
  section: string;
} & Partial<Pick<StudentDetails, (typeof EXTRA_COLUMNS)[number]>>;

export type Parsed = { rows: NewStudent[]; problems: { line: number; reason: string }[] };

/**
 * A class list pasted from a sheet: one student a line, split by tabs or commas.
 * The columns are the name, stream, year and class letter, then (all optional) the
 * student's phone, email, father's phone, mother's phone, blood group and father's name. No roll
 * number is needed: the system makes it. A line may still start with one, for
 * students who already have theirs. A first line that names the columns is skipped.
 */
export function parseList(raw: string): Parsed {
  const rows: NewStudent[] = [];
  const problems: Parsed["problems"] = [];
  raw.split(/\r?\n/).forEach((text, i) => {
    if (!text.trim()) return;
    const cells = text.split(text.includes("\t") ? "\t" : ",").map((c) => c.trim());
    if (i === 0 && /roll|name|student|admission/i.test(cells.slice(0, 2).join(" ")) && !cells.some((c) => /^[1-6]$/.test(c))) return;
    const first = cells[0] ? readRollNo(cells[0]) : null;
    const given = first?.kind === "ok" && cells.length >= 5 ? first.rollNo : undefined;
    const [name = "", stream = "", yearText = "", section = "", ...extra] = given ? cells.slice(1) : cells;
    const year = Number(yearText);
    if (!name || !stream || !section) problems.push({ line: i + 1, reason: "Needs a name, stream, year and class letter" });
    else if (!Number.isInteger(year) || year < 1 || year > 6) problems.push({ line: i + 1, reason: "The year must be a number from 1 to 6" });
    else {
      const row: NewStudent = { name, stream, year, section };
      if (given) row.rollNo = given;
      EXTRA_COLUMNS.forEach((key, n) => { if (extra[n]) row[key] = extra[n]; });
      rows.push(row);
    }
  });
  return { rows, problems };
}

/** A row written back as a line, so a left-out row can be fixed in the box. */
export function asLine(s: NewStudent): string {
  const cells = [...(s.rollNo ? [s.rollNo] : []), s.name, s.stream, String(s.year), s.section, ...EXTRA_COLUMNS.map((k) => s[k] ?? "")];
  while (cells.length && cells[cells.length - 1] === "") cells.pop();
  return cells.join(", ");
}
