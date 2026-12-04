import type { Student } from "../../data/api/students";
import type { User } from "../../domain/types";
import { groupCode } from "../students/codes";

/** What is drawn on one card: the same parts as the card shown on screen. */
export type CardFace = {
  /** What the QR holds. */
  payload: string;
  name: string;
  /** Under the name: roll no. and class, or the role. */
  line: string;
  /** The code written out, for typing when there is no camera. */
  code: string | null;
  /** Small words above the code, when it needs saying what it is for. */
  codeLabel?: string;
};

/** One picture to save: where it goes inside the cards folder, and what is on it. */
export type CardFile = { folder: string[]; file: string; face: CardFace };

/** The folder everything is saved into, dated so a second save never mixes with the first. */
export const rootFolder = (on: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `QR cards ${on.getFullYear()}-${p(on.getMonth() + 1)}-${p(on.getDate())}`;
};

/**
 * A name that every computer accepts as a file or folder name: no slashes,
 * colons or other marks Windows refuses, no dot or space at the ends, not too
 * long. Letters in any script stay as they are.
 */
export function safeName(text: string, fallback = "Unnamed"): string {
  const clean = text
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, 80)
    .trim();
  if (!clean) return fallback;
  // Names Windows keeps for itself.
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(clean) ? `${clean}_` : clean;
}

/** BCA 2 A: the folder a student's card goes in. */
export const classFolder = (s: Pick<Student, "streamCode" | "year" | "section">) =>
  safeName(`${s.streamCode} ${s.year} ${s.section}`, "No class");

export function studentCard(s: Student, code: string): CardFile {
  return {
    folder: ["Students", classFolder(s)],
    file: `${safeName(`${s.rollNo} ${s.name}`, s.rollNo)}.png`,
    face: { payload: code, name: s.name, line: `${s.rollNo} · ${s.streamCode} ${s.year}${s.section}`, code: groupCode(code) },
  };
}

/** A teacher's sign-in card, as it is shown on their QR card in Users & roles. */
export function teacherCard(u: Pick<User, "name" | "teacherCode" | "roleName">, card: { payload: string; cardCode: string }): CardFile {
  const named = u.teacherCode ? `${u.name} (${u.teacherCode})` : u.name;
  return {
    folder: ["Teachers"],
    file: `${safeName(named)}.png`,
    face: { payload: card.payload, name: u.name, line: u.roleName ?? "Teacher", code: card.cardCode || null, codeLabel: card.cardCode ? "No camera? Type this code" : undefined },
  };
}

/** Two people with the same name in one folder: the second becomes "Name (2).png", never a file written over. */
export function uniqueNames(files: CardFile[]): CardFile[] {
  const seen = new Map<string, number>();
  return files.map((f) => {
    const key = [...f.folder, f.file].join("/").toLowerCase();
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return n === 1 ? f : { ...f, file: f.file.replace(/\.png$/, ` (${n}).png`) };
  });
}

/** Plain words for what was saved, e.g. "340 cards (338 students, 2 skipped)". */
export function savedLine(saved: number, skipped: number): string {
  const cards = saved === 1 ? "1 card" : `${saved} cards`;
  return skipped ? `${cards} saved. ${skipped} could not be saved (listed below).` : `${cards} saved.`;
}
