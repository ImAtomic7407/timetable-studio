/**
 * Library hours: what the server says, and the words the desk and a student's
 * page put around it. Amounts are minutes; months "YYYY-MM", days "YYYY-MM-DD".
 */
import { durationText, type LibraryMonth } from "@core";
import { apiBlob, apiRequest } from "../../data/api/apiClient";
import { WORDS } from "../../native/rules";
import type { CameraStatus } from "../auth/useCamera";

/** What the camera box says while no picture shows, and whether "Try again" can help. */
export function cameraWords(status: CameraStatus, errorMessage: string | null, native: boolean): { text: string; retry: boolean } {
  switch (status) {
    case "starting": return { text: "Starting the camera…", retry: false };
    case "denied": return { text: native ? WORDS.cameraOff : "The camera is blocked. Allow it in the browser’s site settings, then try again.", retry: true };
    case "insecure": return { text: "The camera needs a secure (https) address.", retry: false };
    case "unavailable": return { text: "No camera found. Plug in a webcam, then try again.", retry: true };
    case "error": return { text: errorMessage ?? "The camera could not start.", retry: true };
    default: return { text: "Camera off", retry: false };
  }
}

export type { LibraryMonth };
export type DeskStudent = { id: string; name: string; rollNo: string; className: string; hasPhoto: boolean };
export type VisitState = "IN" | "OUT" | "CANCELLED" | "NOT_SCANNED_OUT";
export type Visit = { id: string; state: VisitState | string; inAt: string; outAt: string | null; minutes: number | null };
export type ScanOut = { action: "in" | "wait" | "out"; student: DeskStudent; visit: Visit; waitUntil: string | null };
export type Inside = { id: string; student: DeskStudent; inAt: string };
export type Pace = { daysLeft: number; perDay: number };
export type DayFix = { minutes: number; reason: string; by: string; at: string };
export type Grant = { id: string; month: string; minutes: number; reason: string | null; by: string; at: string };
export type LibraryDay = { day: string; total: number; fixed: DayFix | null; fixes: DayFix[]; visits: Visit[] };
export type LibraryCard = { months: LibraryMonth[]; pace: Pace; grants: Grant[]; days: LibraryDay[] };
export type MyLibrary = { month: LibraryMonth | null; pace: Pace; days: { day: string; total: number }[] };

/** The server's limits (services/library.ts): half-hour steps, 40 h at once, 12 h in a day. */
export const GRANT_STEP = 30;
export const GRANT_MAX = 2400;
export const DAY_MAX = 720;

const json = (b: unknown) => JSON.stringify(b);
const id = encodeURIComponent;

export const libraryApi = {
  scan: (code: string) => apiRequest<ScanOut>("/api/library/scan", { method: "POST", body: json({ code }) }),
  inside: () => apiRequest<Inside[]>("/api/library/inside"),
  cancel: (visitId: string) => apiRequest<unknown>(`/api/library/visits/${id(visitId)}/cancel`, { method: "POST" }),
  card: (studentId: string) => apiRequest<LibraryCard>(`/api/library/students/${id(studentId)}`),
  give: (studentId: string, b: { month: string; minutes: number; reason?: string | null }) =>
    apiRequest<unknown>(`/api/library/students/${id(studentId)}/grants`, { method: "POST", body: json(b) }),
  fixDay: (studentId: string, day: string, b: { minutes: number; reason: string }) =>
    apiRequest<unknown>(`/api/library/students/${id(studentId)}/days/${id(day)}`, { method: "PUT", body: json(b) }),
  photo: (studentId: string) => apiBlob(`/api/library/students/${id(studentId)}/photo`),
  /** A scanned card → the student it belongs to (Students page, needs students.read). */
  byCode: (code: string) => apiRequest<{ studentId: string }>("/api/students/by-code", { method: "POST", body: json({ code }) }),
};

const two = (n: number) => String(n).padStart(2, "0");
/** "09:05", in this device's time. */
export function clockOf(iso: string): string {
  const d = new Date(iso);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** Time since `inAt`, never below nothing (the device clock may be a little behind). */
export function elapsed(inAt: string, now: Date): string {
  return durationText(Math.max(0, Math.floor((now.getTime() - new Date(inAt).getTime()) / 60000)));
}

/** Today in this device's time, "YYYY-MM-DD". */
export function todayLocal(now = new Date()): string {
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

export type ScanTone = "in" | "wait" | "out" | "bad";
export type ScanLine = { tone: ScanTone; title: string; body: string };

/** What the desk says after a card is scanned. */
export function scanLine(r: ScanOut): ScanLine {
  const name = r.student.name;
  const v = r.visit;
  if (r.action === "in") return { tone: "in", title: `${name} is in`, body: `Came in at ${clockOf(v.inAt)}` };
  if (r.action === "out") {
    return { tone: "out", title: `${name} is out`, body: `${durationText(v.minutes ?? 0)} counted (${clockOf(v.inAt)} to ${clockOf(v.outAt ?? v.inAt)})` };
  }
  const after = r.waitUntil ? clockOf(r.waitUntil) : "a few minutes";
  return v.state === "IN"
    ? { tone: "wait", title: `${name} is already in`, body: `Came in at ${clockOf(v.inAt)}. Scan again after ${after} to leave.` }
    : { tone: "wait", title: `${name} just left`, body: `Left at ${clockOf(v.outAt ?? v.inAt)}. Scan again after ${after} to come back in.` };
}

/** One month's numbers as words, and how full its bar is (0–100). */
export function monthBar(m: LibraryMonth) {
  const percent = m.owed <= 0 ? 0 : Math.min(100, Math.round((m.done / m.owed) * 100));
  return { owed: durationText(m.owed), done: durationText(m.done), left: durationText(m.left), percent };
}

const visitLine = (v: Visit): string => {
  if (v.state === "IN") return `${clockOf(v.inAt)} to now (still in)`;
  if (v.state === "NOT_SCANNED_OUT") return `${clockOf(v.inAt)} to (not scanned out)`;
  if (v.state === "CANCELLED") return `${clockOf(v.inAt)} (cancelled)`;
  return `${clockOf(v.inAt)} to ${clockOf(v.outAt ?? v.inAt)} · ${durationText(v.minutes ?? 0)}`;
};

/** Each day as the page shows it: the total, who changed it and why, and what the scans said. */
export function dayLines(days: LibraryDay[]) {
  return days.map((d) => ({
    day: d.day,
    total: durationText(d.total),
    note: d.fixed ? `Set by ${d.fixed.by}: ${d.fixed.reason}` : "",
    visits: d.visits.map(visitLine),
  }));
}

/** "Mon 7 Dec". */
export function dayLabel(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

/** The student's own card shows only while something is owed or done this month. */
export function showMine(m: MyLibrary | null): boolean {
  return !!m?.month && (m.month.owed > 0 || m.month.done > 0);
}
