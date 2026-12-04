import type { DoubtConversation, DoubtList, DoubtMessage, DoubtTeacher, DoubtThread } from "./studentApi";

/** The rules of the Doubts pages, apart from React so they can be checked quickly. */

export const MAX_DOUBT = 2000;
export const PRIVATE_LINE = "Doubts are private between a student and their teacher. You can see how many there are, not what they say.";

export type Composer = { open: true } | { open: false; why: string };
/** Whether the student may write, and the plain sentence when not. A teacher who no longer teaches them wins over a pause. */
export function composerState(c: Pick<DoubtConversation | DoubtThread, "canWrite" | "paused">): Composer {
  if (!c.canWrite) return { open: false, why: "No longer your teacher" };
  if (c.paused) return { open: false, why: "Your teacher has paused messages" };
  return { open: true };
}
/** The small label on a thread row, if it needs one. */
export const threadLabel = (t: Pick<DoubtThread, "canWrite" | "paused">) => {
  const c = composerState(t);
  return c.open ? null : c.why;
};

export type TeacherRow = { ref: string; name: string; subjects: string[]; thread: DoubtThread | null };
/**
 * One list: threads that exist (newest first), then the teachers still to write to.
 * A teacher who no longer teaches the student shows only through the old thread.
 */
export function doubtRows(list: Pick<DoubtList, "teachers" | "threads">): { threads: DoubtThread[]; fresh: DoubtTeacher[] } {
  const threads = [...list.threads].sort((a, b) => b.lastAt.localeCompare(a.lastAt));
  const has = new Set(threads.map((t) => t.ref));
  const fresh = list.teachers.filter((t) => !has.has(t.ref)).sort((a, b) => a.name.localeCompare(b.name));
  return { threads, fresh };
}
export const unreadDoubts = (list: Pick<DoubtList, "threads" | "counts">) =>
  list.counts ? list.counts.unread : list.threads.filter((t) => t.unread).length;

export const subjectsLine = (s: string[]) => s.join(", ");
/** The text to send: tidied and within the limit, or null if there is nothing to send. */
export function doubtText(raw: string): string | null {
  const t = raw.trim();
  return t && t.length <= MAX_DOUBT ? t : null;
}
export const lastWords = (t: Pick<DoubtThread, "last">) => (t.last.length > 90 ? `${t.last.slice(0, 89).trimEnd()}…` : t.last);

/** A time as 13:02 today, else a short date. */
export function sentAt(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return d.toDateString() === now.toDateString() ? hm : `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} · ${hm}`;
}
export type { DoubtMessage };
