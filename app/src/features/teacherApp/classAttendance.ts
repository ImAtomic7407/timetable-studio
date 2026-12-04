import { apiBlob, apiRequest } from "../../data/api/apiClient";
import { saveFile } from "../../native/files";
import { AWAY_TEXT, type Away } from "./markWindow";
import {
  collegeOrPhone, getOnPhone, markOnPhone, noteCollegeScan, openOnPhone, refOfPhoneId, rememberSheet, scanOnPhone,
} from "../../native/localReplies";

/** Mirrors backend/src/services/classAttendance.ts. */
/** How long a scan stays at the bottom of the scanner, unless the next scan replaces it. */
export const SHOW_MS = 2000;

export type Counts = { present: number; total: number };

export type Meeting = {
  date: string;
  period: number;
  classId: string;
  className: string;
  subjectName: string;
  startsAt: string;
  endsAt: string;
  roomName: string | null;
  cover: boolean;
  sheet: ({ id: string } & Counts) | null;
  canOpen: boolean;
  /** Why the teacher cannot take it (not marked in, on leave, in after it ended); missing in an older kept copy. */
  away?: Away | null;
  /** The teacher's own class, but another teacher holds the cover on it; missing in an older kept copy. */
  coveredBy?: string | null;
  /** Another teacher's register is on this class; missing in an older kept copy. */
  takenBy?: string | null;
};

export type SheetStudent = {
  studentId: string;
  rollNo: string;
  name: string;
  phone: string | null;
  hasPhoto: boolean;
  present: boolean;
  how: "scan" | "by_hand" | null;
  markedAt: string | null;
};

export type Sheet = {
  id: string;
  date: string;
  period: number;
  classId: string;
  className: string;
  subjectName: string;
  teacherName: string;
  startsAt: string;
  endsAt: string;
  streamCode: string;
  /** The class is on: codes can be scanned. */
  canScan: boolean;
  /** Marks can be changed by hand until this moment (48 hours after the class). */
  editableUntil: string;
  canEdit: boolean;
  /** Why both switches are off while the teacher is away that day; missing from a copy made on the phone. */
  away?: Away | null;
  students: SheetStudent[];
} & Counts;

/** One past register on the Attendance tab. */
export type SheetRow = {
  id: string;
  date: string;
  period: number;
  classId: string;
  className: string;
  subjectName: string;
  streamCode: string;
  startsAt: string;
  endsAt: string;
  canEdit: boolean;
} & Counts;
export type SheetClass = { classId: string; className: string; streamCode: string };
export type SheetQuery = { stream?: string; classId?: string; before?: string };

export type ScanResult = {
  result: "marked" | "already" | "not_in_class" | "forged" | "old" | "unsigned" | "unknown" | "not_a_code";
  /** Father's name and photo come only for a student on this register. */
  student: { studentId: string; rollNo: string; name: string; fatherName: string | null; phone?: string | null; hasPhoto: boolean; className: string | null } | null;
} & Counts;

/** Which class meeting to open: from a Today card, or a row on the Attendance tab. */
export type MeetingRef = { date: string; period: number; classId: string };

const post = (body: unknown) => ({ method: "POST", body: JSON.stringify(body) });
const at = (id: string) => `/api/class-attendance/${encodeURIComponent(id)}`;

const college = {
  open: (m: MeetingRef) => apiRequest<Sheet>("/api/class-attendance/open", post(m)),
  get: (id: string) => apiRequest<Sheet>(at(id)),
  scan: (id: string, code: string) => apiRequest<ScanResult>(`${at(id)}/scan`, post({ code })),
  mark: (id: string, studentId: string, present: boolean) =>
    apiRequest<Sheet>(`${at(id)}/students/${encodeURIComponent(studentId)}`, { method: "PUT", body: JSON.stringify({ present }) }),
};

/** A register the college sent is kept on the phone (nothing is kept in a browser). */
const kept = async (p: Promise<Sheet>) => { const s = await p; await rememberSheet(s); return s; };

/** A register made on the phone has no id at the college yet: opening the class there gives it one. */
const collegeId = async (id: string) => {
  const ref = refOfPhoneId(id);
  return ref ? (await kept(college.open(ref))).id : id;
};

/**
 * On the phone each register call is answered by the phone when the college
 * does not answer (native/localReplies.ts); marks made then are sent later and
 * checked again by the college.
 */
export const classAttendanceApi = {
  mine: (days = 14) => apiRequest<{ today: string; meetings: Meeting[] }>(`/api/class-attendance/mine?days=${days}`),
  open: (m: MeetingRef) => collegeOrPhone(() => kept(college.open(m)), () => openOnPhone(m)),
  get: (id: string) => collegeOrPhone(async () => {
    const ref = refOfPhoneId(id);
    return kept(ref ? college.open(ref) : college.get(id));
  }, () => getOnPhone(id)),
  sheets: (q: SheetQuery) => apiRequest<{ items: SheetRow[]; classes: SheetClass[] }>(`/api/class-attendance/sheets${sheetsQuery(q)}`),
  photo: (id: string, studentId: string) => apiBlob(`${at(id)}/students/${encodeURIComponent(studentId)}/photo`),
  scan: (id: string, code: string) => collegeOrPhone(async () => {
    const sid = await collegeId(id);
    const r = await college.scan(sid, code);
    await noteCollegeScan(sid, r);
    return r;
  }, () => scanOnPhone(id, code)),
  mark: (id: string, studentId: string, present: boolean) =>
    collegeOrPhone(async () => kept(college.mark(await collegeId(id), studentId, present)), () => markOnPhone(id, studentId, present)),
};

/** "?stream=BCA&classId=bca1a&before=…", leaving out what is not set. */
export function sheetsQuery(q: SheetQuery): string {
  const p = new URLSearchParams();
  for (const k of ["stream", "classId", "before"] as const) if (q[k]) p.set(k, q[k]!);
  const s = p.toString();
  return s ? `?${s}` : "";
}

export const meetingKey = (m: MeetingRef) => `${m.date}|${m.period}|${m.classId}`;

/** "23 of 40 present". */
export const countText = (c: Counts) => `${c.present} of ${c.total} present`;

/** What the scanner says after a code, and whether it is good news. */
export function scanLine(r: ScanResult): { tone: "ok" | "same" | "bad"; title: string; body: string } {
  const who = r.student;
  switch (r.result) {
    case "marked": return { tone: "ok", title: who!.name, body: `${who!.rollNo} · present` };
    case "already": return { tone: "same", title: who!.name, body: "Already marked present" };
    case "not_in_class":
      if (!who) return { tone: "bad", title: "Not in this class", body: "This student is not on this class list" };
      return { tone: "bad", title: who.name, body: who.className ? `Not in this class: ${who.className}` : "Not in this class" };
    case "old": return { tone: "bad", title: "Card replaced", body: `${who?.name ?? "This student"} has a newer card. This one no longer counts.` };
    case "unsigned": return { tone: "bad", title: "Old card", body: `Printed before cards were checked. ${who?.name ?? "The student"} needs a new card from the office; mark by hand if they are here.` };
    case "forged": return { tone: "bad", title: "Card not accepted", body: "This code was not made by the college." };
    case "unknown": return { tone: "bad", title: "Not a student here", body: "This code's roll number is not on the student list" };
    default: return { tone: "bad", title: "Not a student code", body: "Hold the student's QR code inside the frame" };
  }
}

/**
 * The strip at the bottom of the screen after a scan. A student on this
 * register shows with photo, full name and father's name so the teacher can
 * see the card is theirs; any other scan shows only what went wrong.
 */
export type ScanCard = {
  tone: "ok" | "same" | "bad";
  title: string;
  /** "Father: Ramesh Kumar" — only for a student on this register. */
  father: string | null;
  /** "Phone: 98..." the student's own, only for a student on this register. */
  phone: string | null;
  body: string;
  /** Load this student's photo (only when the office has one on file). */
  photoOf: string | null;
  /** Show a photo frame (with initials when there is no photo). */
  person: boolean;
};

export function scanCard(r: ScanResult): ScanCard {
  const line = scanLine(r);
  const who = r.student;
  if ((r.result === "marked" || r.result === "already") && who) {
    return {
      tone: line.tone, title: who.name,
      father: who.fatherName ? `Father: ${who.fatherName}` : null,
      phone: who.phone ? `Phone: ${who.phone}` : null,
      body: `${who.rollNo} · ${r.result === "marked" ? "marked present" : "already present"}`,
      photoOf: who.hasPhoto ? who.studentId : null,
      person: true,
    };
  }
  return { ...line, father: null, phone: null, photoOf: null, person: false };
}

/** "AK" for "Asha Kumari" — shown in the photo frame when there is no photo. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

/** "Today", "Yesterday", or "Mon 21 Sep". */
export function dayLabel(date: string, today: string): string {
  if (date === today) return "Today";
  const [y, m, d] = date.split("-").map(Number);
  const [ty, tm, td] = today.split("-").map(Number);
  const gap = Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(y, m - 1, d)) / 86_400_000);
  if (gap === 1) return "Yesterday";
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

/** Meetings or registers grouped by day, in the order they came (newest day first). */
export function byDay<T extends { date: string }>(meetings: T[]): [string, T[]][] {
  const out = new Map<string, T[]>();
  for (const m of meetings) out.set(m.date, [...(out.get(m.date) ?? []), m]);
  return [...out];
}

/** "Wed 23 Sep, 09:50". */
export function whenText(iso: string): string {
  const d = new Date(iso);
  const day = d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  return `${day}, ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** Under the register: until when marks can be changed, or that they no longer can. */
export function editNote(sheet: Pick<Sheet, "canEdit" | "editableUntil" | "away">): string {
  if (sheet.away) return AWAY_TEXT[sheet.away];
  return sheet.canEdit
    ? `You can change marks until ${whenText(sheet.editableUntil)}, 48 hours after the class.`
    : `This register was closed for changes on ${whenText(sheet.editableUntil)}, 48 hours after the class.`;
}

/** Present first, then absent, each narrowed by a search on name or roll no. */
export function split(students: SheetStudent[], q: string): { present: SheetStudent[]; absent: SheetStudent[] } {
  const list = visible(students, q, "all");
  return { present: list.filter((s) => s.present), absent: list.filter((s) => !s.present) };
}

/** The streams the teacher has registers for, and the classes to pick from (of one stream, when one is picked). */
export function filterLists(classes: SheetClass[], stream: string): { streams: string[]; classes: SheetClass[] } {
  return {
    streams: [...new Set(classes.map((c) => c.streamCode))].sort(),
    classes: classes.filter((c) => !stream || c.streamCode === stream),
  };
}

/** One CSV cell: quoted when it holds a comma, quote or line break; a leading = + - @ is defused for spreadsheets. */
function cell(v: string): string {
  const safe = /^[=+\-@]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** The students who were present, as a CSV file: Name, Roll no., Phone. */
export function presentCsv(sheet: Sheet): string {
  const rows = sheet.students.filter((s) => s.present).map((s) => [s.name, s.rollNo, s.phone ?? ""]);
  return [["Name", "Roll no.", "Phone"], ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

/** "BCA-1st-sem-A_2026-10-09_P3_present.csv". */
export function csvName(sheet: Sheet): string {
  const cls = sheet.className.replace(/[·]/g, " ").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `${cls}_${sheet.date}_P${sheet.period}_present.csv`;
}

/** Puts the file in the browser's downloads (in the phone app: Downloads, then opens it). */
export function download(name: string, text: string): Promise<void> {
  return saveFile(new Blob(["﻿", text], { type: "text/csv;charset=utf-8" }), name);
}

/** The sheet after one student's mark changed here, before the server answers. */
export function withMark(sheet: Sheet, studentId: string, present: boolean, how: SheetStudent["how"] = "by_hand"): Sheet {
  const students = sheet.students.map((s) => (s.studentId === studentId ? { ...s, present, how } : s));
  return { ...sheet, students, present: students.filter((s) => s.present).length };
}

/** The students to list: all, present or absent, narrowed by a search on name or roll no. */
export function visible(students: SheetStudent[], q: string, only: "all" | "present" | "absent"): SheetStudent[] {
  const t = q.trim().toLowerCase();
  return students.filter((s) =>
    (only === "all" || (only === "present") === s.present)
    && (!t || s.name.toLowerCase().includes(t) || s.rollNo.toLowerCase().includes(t)));
}
