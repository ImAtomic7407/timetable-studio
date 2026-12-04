/**
 * What a typed roll number means, said back in plain words while it is typed:
 * 26BCA235 is admission year 2026, stream BCA, number 235 among everyone admitted
 * that year. The server is the one that decides (`backend/src/services/rollNo.ts`);
 * this only reads the same shape so the form can show what it will understand.
 */
export type RollRead =
  | { kind: "empty" }
  | { kind: "bad"; hint: string }
  | { kind: "ok"; rollNo: string; year: number; stream: string; serial: number; line: string };

const SHAPE = /^(\d{2})([A-Z]{2,6})(\d{1,5})$/;

/** The text a person typed, tidied: capitals, no spaces or dashes. */
export const tidyRollNo = (typed: string) => typed.toUpperCase().replace(/[\s\-_/]/g, "");

export function readRollNo(typed: string): RollRead {
  const text = tidyRollNo(typed);
  if (!text) return { kind: "empty" };
  const m = SHAPE.exec(text);
  if (!m) return { kind: "bad", hint: "A roll number looks like 26BCA235: the admission year, the stream, then the number." };
  const serial = Number(m[3]);
  if (serial < 1) return { kind: "bad", hint: "The number at the end starts from 1." };
  const year = 2000 + Number(m[1]);
  const rollNo = `${m[1]}${m[2]}${String(serial).padStart(3, "0")}`;
  return { kind: "ok", rollNo, year, stream: m[2], serial, line: `Admitted ${year} · ${m[2]} · number ${serial}` };
}
