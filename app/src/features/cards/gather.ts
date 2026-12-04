import type { Student, StudentPass, StudentQuery } from "../../data/api/students";
import type { User } from "../../domain/types";
import { studentCard, teacherCard, type CardFile } from "./cardFiles";

type Found = { files: CardFile[]; skipped: { who: string; why: string }[] };

/** The server gives at most this many students, or codes, per question. */
export const BATCH = 200;

/**
 * Every student the page's narrowing finds (not only the ones on screen), and
 * their signed codes from the server, 200 at a time. The codes are never made
 * here: only the server can sign one.
 */
export async function gatherStudents(
  query: StudentQuery,
  step: (text: string) => void,
  api: { list: (q: StudentQuery) => Promise<Student[]>; codes: (ids: string[]) => Promise<StudentPass[]> },
): Promise<Found> {
  const students: Student[] = [];
  for (let before: string | undefined; ;) {
    const rows = await api.list({ ...query, sort: "roll", before, limit: BATCH });
    students.push(...rows);
    step(`Finding students… ${students.length}`);
    if (rows.length < BATCH) break;
    before = rows[rows.length - 1].id;
  }

  const codes = new Map<string, string>();
  for (let i = 0; i < students.length; i += BATCH) {
    for (const p of await api.codes(students.slice(i, i + BATCH).map((s) => s.id))) codes.set(p.studentId, p.code);
    step(`Getting their codes… ${Math.min(i + BATCH, students.length)} of ${students.length}`);
  }

  const files: CardFile[] = [];
  const skipped: Found["skipped"] = [];
  for (const s of students) {
    const code = codes.get(s.id);
    if (code) files.push(studentCard(s, code));
    else skipped.push({ who: `${s.rollNo} ${s.name}`, why: "The server gave no code." });
  }
  return { files, skipped };
}

/** Teachers who can sign in: an account that is on and tied to a teacher on the master list. */
export const teacherAccounts = (users: User[]) =>
  users.filter((u) => u.active && u.teacherId).sort((a, b) => a.name.localeCompare(b.name));

/**
 * Each teacher's sign-in card as it is now, one at a time, the same way as
 * "Show card" on Users & roles (each one shown goes in the audit log). A
 * teacher with no card that can be shown is listed, never given a new one:
 * a new card would stop the one they carry.
 */
export async function gatherTeachers(
  users: User[],
  step: (text: string) => void,
  view: (userId: string) => Promise<{ payload: string; cardCode: string } | null>,
): Promise<Found> {
  const teachers = teacherAccounts(users);
  const files: CardFile[] = [];
  const skipped: Found["skipped"] = [];
  let n = 0;
  for (const t of teachers) {
    step(`Getting teachers' cards… ${++n} of ${teachers.length}`);
    try {
      const card = await view(t.id);
      if (card) files.push(teacherCard(t, card));
      else skipped.push({ who: t.name, why: "No card to show yet. Make one from their QR card on this page." });
    } catch (e) {
      skipped.push({ who: t.name, why: e instanceof Error ? e.message : "Could not be fetched." });
    }
  }
  return { files, skipped };
}
