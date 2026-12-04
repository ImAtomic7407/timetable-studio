import { apiBlob, apiRequest } from "../../data/api/apiClient";

/** Mirrors backend/src/services/doubts.ts (the teacher's side). */
export type DoubtRow = {
  id: string; studentName: string; rollNo: string; className: string; hasPhoto: boolean;
  last: string; lastAt: string; lastFrom: "student" | "teacher"; unread: boolean; answered: boolean; paused: boolean;
};
export type NewDoubt = DoubtRow & { text: string };
export type DoubtClass = { sectionId: string; className: string; unread: number; threads: DoubtRow[] };
export type DoubtsList = {
  new: NewDoubt[]; classes: DoubtClass[];
  viewing?: boolean; counts?: { threads: number; unread: number; new: number };
};
export type DoubtLine = { id: string; fromStudent: boolean; text: string; at: string };
export type DoubtThreadFull = {
  id: string; student: { name: string; rollNo: string; className: string; hasPhoto: boolean };
  answered: boolean; paused: boolean; pausedUntil: string | null; messages: DoubtLine[];
};

const post = (body?: unknown): RequestInit => ({ method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });
export const doubtsApi = {
  list: () => apiRequest<DoubtsList>("/api/doubts"),
  thread: (id: string) => apiRequest<DoubtThreadFull>(`/api/doubts/${encodeURIComponent(id)}`),
  photo: (id: string) => apiBlob(`/api/doubts/${encodeURIComponent(id)}/photo`),
  reply: (id: string, text: string) => apiRequest<DoubtThreadFull>(`/api/doubts/${encodeURIComponent(id)}`, post({ text })),
  answered: (id: string) => apiRequest<{ answered: true }>(`/api/doubts/${encodeURIComponent(id)}/answered`, post()),
  pause: (id: string, days: 0 | 7) => apiRequest<{ paused: boolean; pausedUntil: string | null }>(`/api/doubts/${encodeURIComponent(id)}/pause`, post({ days })),
};

/** Whether the Doubts tab is shown: the permission, or a view-as (the server then sends counts only). */
export const showsDoubts = (keys: string[] | null, viewingAs: boolean) => viewingAs || !!keys?.includes("doubts.answer");

export const MAX_REPLY = 2000;
export const PRIVATE_NOTE = "Doubts are private between a student and their teacher. You can see how many there are, not what they say.";
/** The text to send, tidied, or null when there is nothing to send or it is too long. */
export const replyText = (raw: string): string | null => {
  const t = raw.trim();
  return t && t.length <= MAX_REPLY ? t : null;
};

export const unreadTotal = (l: Pick<DoubtsList, "classes" | "counts">) =>
  l.counts ? l.counts.unread : l.classes.reduce((n, c) => n + c.unread, 0);
export const newCount = (l: Pick<DoubtsList, "new" | "counts">) => (l.counts ? l.counts.new : l.new.length);

/** A row's one line: what was last said, and by whom when it was the teacher. */
export const lineOf = (t: Pick<DoubtRow, "last" | "lastFrom">) => {
  const s = t.last.length > 90 ? `${t.last.slice(0, 89).trimEnd()}…` : t.last;
  return t.lastFrom === "teacher" ? `You: ${s}` : s;
};
/** The small state on a row or thread, if any. */
export const stateOf = (t: Pick<DoubtRow, "paused" | "answered">) => (t.paused ? "Messages paused" : t.answered ? "Answered" : null);

/** 13:02 today, else "5 Nov · 13:02". */
export function whenText(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return d.toDateString() === now.toDateString() ? hm : `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} · ${hm}`;
}
/** The buttons a thread offers: Mark answered until it is, and Pause or Resume. */
export const threadActions = (t: Pick<DoubtThreadFull, "answered" | "paused">) =>
  ({ canMarkAnswered: !t.answered, pauseLabel: t.paused ? "Resume" : "Pause 7 days", pauseDays: (t.paused ? 0 : 7) as 0 | 7 });
