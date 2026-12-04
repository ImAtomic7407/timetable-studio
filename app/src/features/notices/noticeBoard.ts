import { apiRequest } from "../../data/api/apiClient";

/** Rules of the office's Notice board page, kept out of the screen so they can be checked without a browser. */

// The server's limits (backend/src/services/noticeBoard.ts).
export const MAX_TITLE = 140;
export const MAX_BODY = 4000;
/** A notice with no last day stays on the students' board this long. */
export const NOTICE_DAYS = 90;
export const UNTIL_DAYS = 366;

export type Targets = {
  streams: { id: string; name: string; code: string }[];
  classes: { id: string; name: string; streamId: string; year: number }[];
};
export type Notice = {
  id: string; cursor?: string; title: string; body: string; until: string | null; everyone: boolean; byTeacher: boolean; authorName: string;
  to: { kind: "stream" | "class" | "student" | "teacher"; id: string; name: string }[]; createdAt: string; updatedAt: string;
};
/** A student or a teacher's sign-in chosen by name. */
export type Person = { kind: "student" | "teacher"; id: string; name: string };
/** `everyone` means every student; teachers in `people` are told either way. */
export type Draft = { title: string; body: string; until: string; everyone: boolean; streamIds: string[]; classIds: string[]; people: Person[] };
/** The people search: names, roll numbers and classes only. */
export type FoundPeople = {
  students: { id: string; name: string; rollNo: string; className: string }[];
  teachers: { id: string; name: string }[];
};

const enc = encodeURIComponent;
export const noticeApi = {
  targets: () => apiRequest<Targets>("/api/notice-board/targets"),
  people: (q: string) => apiRequest<FoundPeople>(`/api/notice-board/people?q=${enc(q)}`),
  list: (limit: number, before?: string) => {
    const q = new URLSearchParams({ limit: String(limit) });
    if (before) q.set("before", before);
    return apiRequest<{ notices: Notice[] }>(`/api/notice-board?${q}`).then((r) => r.notices);
  },
  post: (d: Draft) => apiRequest<Notice>("/api/notice-board", { method: "POST", body: JSON.stringify(payload(d)) }),
  change: (id: string, d: Draft) => apiRequest<Notice>(`/api/notice-board/${enc(id)}`, { method: "PATCH", body: JSON.stringify(payload(d)) }),
  remove: (id: string) => apiRequest<void>(`/api/notice-board/${enc(id)}`, { method: "DELETE" }),
};

const idsOf = (people: Person[], kind: Person["kind"]) => people.filter((p) => p.kind === kind).map((p) => p.id);

/** What is sent: all students or the chosen streams, classes and students (never both), plus any teachers. */
export const payload = (d: Draft) => ({
  title: d.title.trim(), body: d.body.trim(), until: d.until || null,
  everyone: d.everyone, streamIds: d.everyone ? [] : d.streamIds, classIds: d.everyone ? [] : d.classIds,
  studentIds: d.everyone ? [] : idsOf(d.people, "student"), teacherIds: idsOf(d.people, "teacher"),
});

export const emptyDraft = (): Draft => ({ title: "", body: "", until: "", everyone: false, streamIds: [], classIds: [], people: [] });
const isPerson = (t: Notice["to"][number]): t is Person => t.kind === "student" || t.kind === "teacher";
export const draftOf = (n: Notice): Draft => ({
  title: n.title, body: n.body, until: n.until ?? "", everyone: n.everyone,
  streamIds: n.to.filter((t) => t.kind === "stream").map((t) => t.id),
  classIds: n.to.filter((t) => t.kind === "class").map((t) => t.id),
  people: n.to.filter(isPerson).map(({ kind, id, name }) => ({ kind, id, name })),
});

const pad = (n: number) => String(n).padStart(2, "0");
const fromIso = (iso: string) => new Date(`${iso}T12:00:00`);
export const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const addDays = (iso: string, n: number) => {
  const d = fromIso(iso);
  d.setDate(d.getDate() + n);
  return isoDay(d);
};
export const shortDay = (iso: string) => fromIso(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });

export function draftProblem(d: Draft, today: string, untilWas: string | null = null): string | null {
  if (!d.title.trim()) return "Give the notice a heading.";
  if (d.title.trim().length > MAX_TITLE) return `Keep the heading to ${MAX_TITLE} letters.`;
  if (d.body.trim().length > MAX_BODY) return `Keep the notice to ${MAX_BODY} letters.`;
  if (!d.everyone && !d.streamIds.length && !d.classIds.length && !d.people.length) {
    return "Choose who it is for: all students, a stream, a class, students or teachers.";
  }
  // A last day left as it was may have passed; only a new one is checked.
  if (d.until && d.until !== untilWas) {
    if (d.until < today) return "The last day cannot be in the past.";
    if (d.until > addDays(today, UNTIL_DAYS)) return "A notice can stay up for at most a year.";
  }
  return null;
}

/** The last day a notice is on the students' board. */
export const lastDay = (n: Pick<Notice, "until" | "createdAt">) => n.until ?? addDays(isoDay(new Date(n.createdAt)), NOTICE_DAYS);
export const showing = (n: Pick<Notice, "until" | "createdAt">, today: string) => lastDay(n) >= today;

/** Who a notice is for, in words: with all students, `to` holds only the teachers also told. */
export const audienceText = (n: Pick<Notice, "everyone" | "to">) =>
  [...(n.everyone ? ["All students"] : []), ...n.to.map((t) => t.name)].join(", ");

/** The classes grouped under their stream, for the "who sees it" choice. */
export const classesByStream = (t: Targets) =>
  t.streams.map((s) => ({ stream: s, classes: t.classes.filter((c) => c.streamId === s.id) })).filter((g) => g.classes.length > 0);

/** Picking a whole stream covers its classes, so they are not also listed one by one. */
export function toggleStream(d: Draft, streamId: string, t: Targets): Draft {
  const on = d.streamIds.includes(streamId);
  const inStream = new Set(t.classes.filter((c) => c.streamId === streamId).map((c) => c.id));
  return on
    ? { ...d, streamIds: d.streamIds.filter((x) => x !== streamId) }
    : { ...d, everyone: false, streamIds: [...d.streamIds, streamId], classIds: d.classIds.filter((c) => !inStream.has(c)) };
}
export const toggleClass = (d: Draft, classId: string): Draft => ({
  ...d, everyone: false,
  classIds: d.classIds.includes(classId) ? d.classIds.filter((x) => x !== classId) : [...d.classIds, classId],
});
