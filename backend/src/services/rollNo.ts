import { ValidationError } from "./errors.js";

/**
 * Roll numbers, e.g. 26BCA235: `26` is the admission year (2026), `BCA` the
 * stream the student was admitted to, `235` their serial among everyone admitted
 * that year, all streams together. A roll number is an identity, not a place: it
 * is made once at admission and never rebuilt when the student later changes
 * class or stream.
 *
 * This file is the only place that reads or writes the shape. The database
 * keeps the whole text (`rollNo`) and its parts (`admissionYear`, `serial`);
 * every write goes through `parseRollNo`, so they cannot drift apart.
 */

export type RollNo = {
  /** The canonical text: "26BCA235". */
  rollNo: string;
  /** The four-digit admission year: 2026. */
  admissionYear: number;
  streamCode: string;
  serial: number;
};

const SHAPE = /^(\d{2})([A-Z]{2,6})(\d{1,5})$/;

/** Century the two-digit year is read in. Colleges here admit in 20YY. */
const CENTURY = 2000;

/** The text a person typed, tidied: capitals, no spaces or dashes. */
export function tidyRollNo(typed: string): string {
  return String(typed ?? "").toUpperCase().replace(/[\s\-_/]/g, "");
}

/** Make the canonical text from its parts. The serial has at least three digits. */
export function formatRollNo(admissionYear: number, streamCode: string, serial: number): string {
  const yy = String(admissionYear - CENTURY).padStart(2, "0");
  return `${yy}${streamCode}${String(serial).padStart(3, "0")}`;
}

/** Read a typed roll number, or say plainly what is wrong with it. */
export function parseRollNo(typed: string): RollNo {
  const text = tidyRollNo(typed);
  if (!text) throw new ValidationError("The roll number is needed, like 26BCA235");
  const m = SHAPE.exec(text);
  if (!m) {
    throw new ValidationError(`"${String(typed).trim()}" is not a roll number. It looks like 26BCA235: the admission year, the stream, then the number`);
  }
  const serial = Number(m[3]);
  if (serial < 1) throw new ValidationError("The number at the end of a roll number starts from 1");
  const admissionYear = CENTURY + Number(m[1]);
  return { rollNo: formatRollNo(admissionYear, m[2], serial), admissionYear, streamCode: m[2], serial };
}

// ---- The year a student joined ----------------------------------------------

/** The stream code as it must be written to sit inside a roll number. */
export const STREAM_SHAPE = /^[A-Z]{2,6}$/;

/** The biggest number a roll number can carry (five digits). */
export const MAX_SERIAL = 99999;

/** The month a college session starts (June). A January admission still belongs to the session that began the June before. */
const SESSION_STARTS_IN_MONTH = 6;

/** The year the current session began, from a day written "2026-10-07". */
export function sessionYear(day: string): number {
  const [y, m] = day.split("-").map(Number);
  return m >= SESSION_STARTS_IN_MONTH ? y : y - 1;
}

/**
 * The year a student in year N of their course joined, in this session: a
 * first-year joined this session, a second-year the one before, and so on.
 */
export const joinedYearFor = (session: number, studyYear: number) => session - (Math.max(studyYear, 1) - 1);

/** A joined year must be sensible: no further ahead than next session, no more than six sessions back. */
export function checkJoinedYear(year: number, session: number): void {
  if (!Number.isInteger(year) || year > session + 1 || year < session - 6) {
    throw new ValidationError(`The year joined must be between ${session - 6} and ${session + 1}`);
  }
}

/** Make a roll number and prove it reads back the same, so one that cannot be read is never stored. */
export function makeRollNo(admissionYear: number, streamCode: string, serial: number): string {
  if (!STREAM_SHAPE.test(streamCode)) {
    throw new ValidationError(`The stream code "${streamCode}" cannot go into a roll number: it must be 2 to 6 capital letters`);
  }
  if (serial < 1 || serial > MAX_SERIAL) throw new ValidationError(`No more roll numbers are left for ${admissionYear}`);
  const text = formatRollNo(admissionYear, streamCode, serial);
  parseRollNo(text);
  return text;
}
