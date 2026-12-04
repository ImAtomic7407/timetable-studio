import { dayOf } from "../../domain/dayOf";
import { apiRequest } from "../../data/api/apiClient";
import type { TeachingClass } from "./material";
import type { FileOut, FileRef } from "../files/types";
import type { PostDraft } from "../../native/outbox";

/** Rules of the teacher's Homework tab, kept out of the screen so they can be checked without a browser. */

// The server's limits (services/classBoard.ts, services/noticeBoard.ts).
export const MAX_TITLE = 140;
export const MAX_DETAILS = 2000;
export const MAX_BODY = 4000;
export const AHEAD_DAYS = 120;
/** A notice with no last day stays on the board this long. */
export const NOTICE_DAYS = 90;

export type BoardSubject = { id: string; name: string; kind: "theory" | "lab" | "fixed"; next: string[] };
export type BoardClass = { id: string; sectionId: string | null; name: string; stream: string; year: number; subjects: BoardSubject[] };
export type MyHomework = {
  id: string; classId: string | null; className: string; subjectId: string; subjectName: string;
  title: string; details: string; files: FileOut[]; dueDate: string; dueAt: string; open: boolean; createdAt: string; updatedAt: string;
};
export type MyNotice = {
  id: string; title: string; body: string; until: string | null;
  to: { kind: "stream" | "class"; id: string; name: string }[]; createdAt: string; updatedAt: string;
};

const id = (x: string) => encodeURIComponent(x);
export const boardApi = {
  classes: () => apiRequest<{ today: string; classes: BoardClass[] }>("/api/class-board/classes"),
  mine: () => apiRequest<{ today: string; homework: MyHomework[]; notices: MyNotice[] }>("/api/class-board/mine"),
  removeHomework: (hwId: string) => apiRequest<void>(`/api/class-board/homework/${id(hwId)}`, { method: "DELETE" }),
  postNotice: (d: { title: string; body: string; until: string | null; classIds: string[] }) =>
    apiRequest<MyNotice>("/api/class-board/notices", { method: "POST", body: JSON.stringify(d) }),
  changeNotice: (nId: string, d: { title: string; body: string; until?: string | null; classIds?: string[] }) =>
    apiRequest<MyNotice>(`/api/class-board/notices/${id(nId)}`, { method: "PATCH", body: JSON.stringify(d) }),
  removeNotice: (nId: string) => apiRequest<void>(`/api/class-board/notices/${id(nId)}`, { method: "DELETE" }),
};

const pad = (n: number) => String(n).padStart(2, "0");
const fromIso = (iso: string) => new Date(`${iso}T12:00:00`);
export const addDays = (iso: string, n: number) => {
  const d = fromIso(iso);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
export const shortDay = (iso: string) => fromIso(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
export const dayWords = (iso: string, today: string) =>
  iso === today ? "Today" : iso === addDays(today, 1) ? "Tomorrow" : shortDay(iso);

/** One choice per class and subject the teacher teaches ("BCA 1st sem · A · Programming in C"). */
export type Pair = { key: string; classId: string; className: string; subject: BoardSubject };
export const pairs = (classes: BoardClass[]): Pair[] =>
  classes.flatMap((c) => c.subjects.map((s) => ({ key: `${c.id}|${s.id}`, classId: c.id, className: c.name, subject: s })));
export const pairLabel = (p: Pair) => `${p.className} · ${p.subject.name}${p.subject.kind === "lab" ? " (lab)" : ""}`;

/** One-tap due days: the next classes of that subject with that class. */
export const dueChoices = (s: BoardSubject | undefined, today: string) =>
  (s?.next ?? []).map((date, i) => ({ date, label: dayWords(date, today), hint: i === 0 ? "next class" : "class after" }));

export function homeworkProblem(d: { pair: Pair | undefined; title: string; details: string; dueDate: string }, today: string): string | null {
  if (!d.pair) return "Choose the class and subject.";
  if (!d.title.trim()) return "Say what the homework is.";
  if (d.title.trim().length > MAX_TITLE) return `Keep the homework line to ${MAX_TITLE} letters.`;
  if (d.details.trim().length > MAX_DETAILS) return `Keep the details to ${MAX_DETAILS} letters.`;
  return dueProblem(d.dueDate, today);
}
/** What new homework sends: trimmed texts and its files in order (an empty list when it has none). */
export const homeworkBody = (d: { classId: string; subjectId: string; title: string; details: string; dueDate: string }, files: FileRef[]) =>
  ({ classId: d.classId, subjectId: d.subjectId, title: d.title.trim(), details: d.details.trim(), dueDate: d.dueDate, files });
/** New homework as the phone keeps it when it cannot be sent yet: the texts, the files in order, and the class words for its waiting row. */
export const homeworkPost = (
  d: { classId: string; subjectId: string; title: string; details: string; dueDate: string }, files: PostDraft["files"], label: string,
): PostDraft => {
  const { files: _none, ...body } = homeworkBody(d, []);
  return { area: "homework", body, files, label };
};
/** A kept homework back in the form (Change date): its class and words; its old day only if it is still ahead. */
export function restoreHomework(draft: PostDraft, all: Pair[], today: string): { pairKey: string; title: string; details: string; due: string } {
  const b = draft.body as { classId?: string; subjectId?: string; title?: string; details?: string; dueDate?: string };
  const key = `${b.classId ?? ""}|${b.subjectId ?? ""}`;
  return {
    pairKey: all.some((p) => p.key === key) ? key : "",
    title: b.title ?? "", details: b.details ?? "",
    due: b.dueDate && b.dueDate >= today ? b.dueDate : "",
  };
}
/** What a change to homework sends: the whole list of files it should have afterwards. */
export const homeworkChange = (d: { title: string; details: string; dueDate: string }, files: FileRef[]) =>
  ({ title: d.title.trim(), details: d.details.trim(), dueDate: d.dueDate, files });

export function dueProblem(dueDate: string, today: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return "Choose when it is due.";
  if (dueDate < today) return "The due day cannot be in the past.";
  if (dueDate > addDays(today, AHEAD_DAYS)) return `Homework can be set at most ${AHEAD_DAYS} days ahead.`;
  return null;
}
export function noticeProblem(d: { title: string; body: string; until: string; classIds: string[] }, today: string, untilWas: string | null = null): string | null {
  if (!d.title.trim()) return "Give the notice a heading.";
  if (d.title.trim().length > MAX_TITLE) return `Keep the heading to ${MAX_TITLE} letters.`;
  if (d.body.trim().length > MAX_BODY) return `Keep the notice to ${MAX_BODY} letters.`;
  if (!d.classIds.length) return "Choose at least one class.";
  // A last day left as it was may have passed; noticeChange then leaves it out, so the server keeps it unchecked.
  if (d.until && d.until !== untilWas && d.until < today) return "The last day cannot be in the past.";
  return null;
}

/** What a notice change sends: the last day only when it was changed (a passed one left as it was is kept). */
export function noticeChange(d: { title: string; body: string; until: string; ids: string[]; idsTouched: boolean }, untilWas: string | null) {
  return {
    title: d.title.trim(), body: d.body.trim(),
    ...(d.until === (untilWas ?? "") ? {} : { until: d.until || null }),
    ...(d.idsTouched ? { classIds: d.ids } : {}),
  };
}

/** The teacher's classes in the shape the class ticks (shared with Material) take. */
export const pickerClasses = (classes: BoardClass[]): TeachingClass[] =>
  classes.map((c) => ({ id: c.id, name: c.name, year: c.year, stream: c.stream, subjects: c.subjects.map((s) => s.name) }));

/** A notice names its classes by class-list id; back to the ids the ticks use. */
export const noticeClassIds = (n: MyNotice, classes: BoardClass[]) =>
  n.to.flatMap((t) => classes.filter((c) => t.kind === "class" && c.sectionId === t.id).map((c) => c.id));

/** Homework still to come first (soonest first), then what is already due (newest first). */
export function splitHomework(list: MyHomework[]) {
  const coming = list.filter((h) => h.open).sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.dueAt.localeCompare(b.dueAt));
  const past = list.filter((h) => !h.open).sort((a, b) => b.dueDate.localeCompare(a.dueDate) || b.dueAt.localeCompare(a.dueAt));
  return { coming, past };
}

/** Is a notice still on the students' board? */
export const noticeShowing = (n: MyNotice, today: string) =>
  n.until ? n.until >= today : addDays(dayOf(n.createdAt), NOTICE_DAYS) >= today;
export const noticeShowText = (n: MyNotice, today: string) =>
  !noticeShowing(n, today) ? "Off the board" : n.until ? `Showing until ${shortDay(n.until)}` : `Showing until ${shortDay(addDays(dayOf(n.createdAt), NOTICE_DAYS))}`;
