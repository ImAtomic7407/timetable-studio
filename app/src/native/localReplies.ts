import { rollFromStudentCode, STUDENT_CODE_LENGTH } from "@core/studentCode";
import type { MarkPayload, ScanPayload } from "@core/queueItem";
import { ApiError, BackendUnreachableError } from "../data/api/apiClient";
import type { Meeting, MeetingRef, ScanResult, Sheet, SheetStudent } from "../features/teacherApp/classAttendance";
import { packPart } from "./pack";
import { keepsCopy } from "./platform";
import { AWAY_TEXT } from "../features/teacherApp/markWindow";
import { enqueue, sendWaiting, waiting } from "./queue";
import { isAway } from "./reach";
import { db } from "./store";
import { seal, unseal } from "./vault";

/**
 * A teacher's register answered on the phone when the college does not answer:
 * opened from the class lists in the pack, a scanned card read against the list,
 * a mark kept on the phone and signed into the queue (queue.ts sends it later and
 * the server checks it all again). The rules are plain functions so each can be
 * tested alone; the few functions at the bottom read and write the phone's store.
 */

/** Same numbers as backend/src/services/classAttendance.ts. */
const EARLY_MINUTES = 5;
const SCAN_LATE_MINUTES = 10;
const EDIT_HOURS = 48;
/** The signed card: 18-character student code + key version + signature (backend studentPass.ts). */
const PASS_LENGTH = 27;
const MIN = 60_000;

export type RosterStudent = { id: string; rollNo: string; name: string; fatherName: string | null; phone: string | null; photo: string | null };
export type RosterClass = { classId: string; className: string; students: RosterStudent[] };

/** The id of a register made on the phone. */
export const phoneSheetId = (m: MeetingRef) => `phone:${m.date}|${m.period}|${m.classId}`;

export function refOfPhoneId(id: string): MeetingRef | null {
  const m = /^phone:(\d{4}-\d{2}-\d{2})\|(\d{1,2})\|(.{1,100})$/.exec(id);
  return m ? { date: m[1], period: Number(m[2]), classId: m[3] } : null;
}

const at = (date: string, hhmm: string) => {
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi] = (hhmm || "00:00").split(":").map(Number);
  return new Date(y, mo - 1, d, h, mi);
};

/** The moments that decide what a register allows: like the server's openableAt, scanWindow, editableUntil. */
export function windows(date: string, startsAt: string, endsAt: string) {
  const end = at(date, endsAt || startsAt).getTime();
  return {
    opensAt: new Date(at(date, startsAt).getTime() - EARLY_MINUTES * MIN),
    scanUntil: new Date(end + SCAN_LATE_MINUTES * MIN),
    editableUntil: new Date(end + EDIT_HOURS * 60 * MIN),
  };
}

const counted = (s: Sheet): Sheet => ({ ...s, present: s.students.filter((x) => x.present).length, total: s.students.length });

/**
 * The register for a class meeting: the copy last seen from the college when
 * there is one (with its marks), else the class list with everyone absent.
 * What it allows is worked out again from the clock.
 */
export function buildSheet(meeting: Meeting, roster: RosterClass, kept: Sheet | null, now: Date): Sheet {
  const w = windows(meeting.date, meeting.startsAt, meeting.endsAt);
  const students: SheetStudent[] = kept?.students ?? roster.students.map((s) => ({
    studentId: s.id, rollNo: s.rollNo, name: s.name, phone: s.phone, hasPhoto: s.photo !== null, present: false, how: null, markedAt: null,
  }));
  return counted({
    id: kept?.id ?? phoneSheetId(meeting),
    date: meeting.date, period: meeting.period, classId: meeting.classId,
    className: meeting.className, subjectName: meeting.subjectName,
    teacherName: kept?.teacherName ?? "", streamCode: kept?.streamCode ?? "",
    startsAt: meeting.startsAt, endsAt: meeting.endsAt,
    canScan: now >= w.opensAt && now <= w.scanUntil,
    editableUntil: w.editableUntil.toISOString(),
    canEdit: now <= w.editableUntil,
    students, present: 0, total: 0,
  });
}

/** Why a class cannot be opened here, or null when it can. */
export function openRefusal(meeting: Meeting | undefined, roster: RosterClass | undefined, now: Date): string | null {
  if (!meeting || !roster) return "This class can't be opened on this phone yet. Open it again in a moment.";
  if (meeting.takenBy) return `${meeting.takenBy} has already taken this class's attendance.`;
  if (meeting.coveredBy) return `${meeting.coveredBy} is taking this class.`;
  if (meeting.away) return AWAY_TEXT[meeting.away];
  const w = windows(meeting.date, meeting.startsAt, meeting.endsAt);
  if (now < w.opensAt) return "This class opens 5 minutes before it starts.";
  if (now > w.editableUntil) return `Attendance can be taken up to ${EDIT_HOURS} hours after a class ends`;
  return null;
}

export type CardRead = { kind: "none" } | { kind: "unsigned" | "pass"; rollNo: string; code: string };

/** What a scanned code holds, read without a key: the signature is checked by the college later. */
export function readCard(raw: string): CardRead {
  const code = (raw ?? "").toUpperCase().replace(/[\s-]/g, "");
  if (code.length === STUDENT_CODE_LENGTH) {
    const rollNo = rollFromStudentCode(code);
    return rollNo ? { kind: "unsigned", rollNo, code } : { kind: "none" };
  }
  if (code.length !== PASS_LENGTH) return { kind: "none" };
  const rollNo = rollFromStudentCode(code.slice(0, STUDENT_CODE_LENGTH));
  return rollNo ? { kind: "pass", rollNo, code } : { kind: "none" };
}

/** A scan answered from the register and the class lists. `mark` is set when the student is to be marked present. */
export function localScan(sheet: Sheet, rosters: RosterClass[], raw: string): { reply: ScanResult; mark: { studentId: string; code: string } | null } {
  const counts = { present: sheet.present, total: sheet.total };
  const card = readCard(raw);
  if (card.kind === "none") return { reply: { result: "not_a_code", student: null, ...counts }, mark: null };

  const row = sheet.students.find((s) => s.rollNo === card.rollNo);
  const listed = rosters.flatMap((c) => c.students.map((s) => ({ s, className: c.className })));
  const known = listed.find((x) => x.s.rollNo === card.rollNo);
  if (!row) {
    const student = known
      ? { studentId: known.s.id, rollNo: known.s.rollNo, name: known.s.name, fatherName: null, hasPhoto: false, className: known.className }
      : null;
    return { reply: { result: "not_in_class", student, ...counts }, mark: null };
  }
  const student = {
    studentId: row.studentId, rollNo: row.rollNo, name: row.name, phone: row.phone, hasPhoto: row.hasPhoto,
    fatherName: known?.s.fatherName ?? null, className: sheet.className,
  };
  if (card.kind === "unsigned") return { reply: { result: "unsigned", student, ...counts }, mark: null };
  if (row.present) return { reply: { result: "already", student, ...counts }, mark: null };
  return { reply: { result: "marked", student, present: counts.present + 1, total: counts.total }, mark: { studentId: row.studentId, code: card.code } };
}

/** The register after one mark made here. */
export function marked(sheet: Sheet, studentId: string, present: boolean, how: SheetStudent["how"], now: Date): Sheet {
  return counted({
    ...sheet,
    students: sheet.students.map((s) => (s.studentId === studentId ? { ...s, present, how: present ? how : null, markedAt: present ? now.toISOString() : null } : s)),
  });
}

// ---- The phone's store ------------------------------------------------------------------

type Sealed = Parameters<typeof unseal>[0];
const KEPT = "sheet:";
const keyOf = (m: MeetingRef) => `${KEPT}${m.date}|${m.period}|${m.classId}`;

/** Keep the copy of a register the college just sent, so the class can go on if the college stops answering. */
export async function rememberSheet(sheet: Sheet): Promise<void> {
  if (!keepsCopy()) return;
  try {
    const store = await db();
    await store.put("pack", await seal(sheet), keyOf(sheet));
    // Only registers that can still change are worth keeping.
    const oldest = new Date(Date.now() - (EDIT_HOURS + 24) * 60 * MIN).toISOString().slice(0, 10);
    for (const k of (await store.getAllKeys("pack")) as string[]) {
      if (k.startsWith(KEPT) && k.slice(KEPT.length, KEPT.length + 10) < oldest) await store.delete("pack", k);
    }
  } catch {
    // Locked or a browser: nothing is kept.
  }
}

async function keptSheet(match: (s: Sheet) => boolean): Promise<Sheet | null> {
  try {
    const store = await db();
    for (const k of (await store.getAllKeys("pack")) as string[]) {
      if (!k.startsWith(KEPT)) continue;
      const s = (await unseal((await store.get("pack", k)) as Sealed)) as Sheet;
      if (match(s)) return s;
    }
  } catch {
    // Unreadable: start from the class list.
  }
  return null;
}

const notHere = (message: string, code: string) => new ApiError(message, 422, code, null);

async function sheetFor(ref: MeetingRef, now: Date): Promise<Sheet> {
  const today = await packPart<{ meetings: Meeting[] }>("today");
  const rosters = (await packPart<RosterClass[]>("classes")) ?? [];
  const meeting = today?.meetings.find((m) => m.date === ref.date && m.period === ref.period && m.classId === ref.classId);
  const roster = rosters.find((r) => r.classId === ref.classId);
  const why = openRefusal(meeting, roster, now);
  if (why) throw notHere(why, "not_open");
  const kept = await keptSheet((s) => s.date === ref.date && s.period === ref.period && s.classId === ref.classId);
  return buildSheet(meeting!, roster!, kept, now);
}

async function sheetById(id: string, now: Date): Promise<Sheet> {
  const ref = refOfPhoneId(id) ?? (await keptSheet((s) => s.id === id));
  if (!ref) throw notHere("This register can't be opened on this phone yet. Open it again in a moment.", "not_open");
  return sheetFor({ date: ref.date, period: ref.period, classId: ref.classId }, now);
}

export function openOnPhone(ref: MeetingRef, now = new Date()): Promise<Sheet> {
  return sheetFor(ref, now);
}

export function getOnPhone(id: string, now = new Date()): Promise<Sheet> {
  return sheetById(id, now);
}

const NOT_KEPT = "This mark could not be kept. Please try again.";

export async function scanOnPhone(id: string, raw: string, now = new Date()): Promise<ScanResult> {
  const sheet = await sheetById(id, now);
  if (!sheet.canScan) throw notHere("The class is over: codes can no longer be scanned. Mark by hand if needed.", "scan_closed");
  const { reply, mark } = localScan(sheet, (await packPart<RosterClass[]>("classes")) ?? [], raw);
  if (!mark) return reply;
  const payload: ScanPayload = { date: sheet.date, period: sheet.period, classId: sheet.classId, code: mark.code };
  if (!(await enqueue("attendance.scan", payload, now))) throw notHere(NOT_KEPT, "not_kept");
  await rememberSheet(marked(sheet, mark.studentId, true, "scan", now));
  return reply;
}

export async function markOnPhone(id: string, studentId: string, present: boolean, now = new Date()): Promise<Sheet> {
  const sheet = await sheetById(id, now);
  if (!sheet.canEdit) throw notHere(`Marks can be changed for ${EDIT_HOURS} hours after the class. Ask the office to change this one.`, "sheet_closed");
  if (!sheet.students.some((s) => s.studentId === studentId)) throw notHere("This student is not on this class list.", "not_in_class");
  const payload: MarkPayload = { date: sheet.date, period: sheet.period, classId: sheet.classId, studentId, present };
  if (!(await enqueue("attendance.mark", payload, now))) throw notHere(NOT_KEPT, "not_kept");
  const next = marked(sheet, studentId, present, "by_hand", now);
  await rememberSheet(next);
  return next;
}

/** A mark the college took just now: the kept copy shows it too, so it is still there if the college stops answering. */
export async function noteCollegeScan(id: string, reply: ScanResult): Promise<void> {
  if (!keepsCopy() || reply.result !== "marked" || !reply.student) return;
  const kept = await keptSheet((s) => s.id === id);
  if (kept) await rememberSheet(marked(kept, reply.student.studentId, true, "scan", new Date()));
}

/**
 * The college's answer when it answers, else this phone's. In a browser it is always the college.
 * Marks still waiting on the phone go first, so the college's register already holds them.
 */
export async function collegeOrPhone<T>(college: () => Promise<T>, phone: () => Promise<T>): Promise<T> {
  if (!keepsCopy()) return college();
  if (isAway()) return phone();
  try {
    if ((await waiting()).some((w) => !w.answer)) await sendWaiting();
    return await college();
  } catch (e) {
    if (e instanceof BackendUnreachableError) return phone();
    throw e;
  }
}
