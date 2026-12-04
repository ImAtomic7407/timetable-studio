import { apiRequest } from "../../data/api/apiClient";
import type { StudentField } from "../../data/api/studentFields";
import { addDays, type Draft } from "./noticeBoard";

/** Mirrors backend/src/services/fieldRequests.ts (the office's side). */
export type OfficeRequest = {
  id: string; field: { id: string; label: string; kind: string; private: boolean };
  note: string; until: string | null; everyone: boolean; to: { kind: "stream" | "class"; id: string; name: string }[];
  createdByName: string; createdAt: string; closedAt: string | null; open: boolean; asked: number; answered: number | null;
  /** Students must answer before the app opens. */
  mandatory?: boolean;
};
export type Progress = { asked: number; answered: number; byClass: { classId: string; className: string; asked: number; answered: number }[] };
export type MissingRow = { name: string; rollNo: string; className: string };
export type RequestDraft = { fieldId: string; note: string; until: string; mandatory: boolean } & Pick<Draft, "everyone" | "streamIds" | "classIds">;

export const MAX_NOTE = 2000;
const enc = encodeURIComponent;
export const requestApi = {
  list: () => apiRequest<{ requests: OfficeRequest[] }>("/api/notice-board/requests").then((r) => r.requests),
  create: (d: RequestDraft) => apiRequest<OfficeRequest>("/api/notice-board/requests", { method: "POST", body: JSON.stringify(payload(d)) }),
  close: (id: string) => apiRequest<OfficeRequest>(`/api/notice-board/requests/${enc(id)}/close`, { method: "POST" }),
  progress: (id: string) => apiRequest<Progress>(`/api/notice-board/requests/${enc(id)}/progress`),
  missing: (id: string, after?: string) =>
    apiRequest<{ rows: MissingRow[]; next: string | null }>(`/api/notice-board/requests/${enc(id)}/missing${after ? `?after=${enc(after)}` : ""}`),
};

export const emptyRequest = (): RequestDraft => ({ fieldId: "", note: "", until: "", mandatory: false, everyone: false, streamIds: [], classIds: [] });
/** What is sent: the field, why, the last day, and everyone or the chosen streams and classes (never both). */
export const payload = (d: RequestDraft) => ({
  fieldId: d.fieldId, note: d.note.trim(), until: d.until || null, mandatory: d.mandatory,
  everyone: d.everyone, streams: d.everyone ? [] : d.streamIds, classes: d.everyone ? [] : d.classIds,
});

/** The fields that can be asked for: in use, not a club, and private ones only for people who may see private answers. */
export const askableFields = (fields: StudentField[], mayPrivate: boolean) =>
  fields.filter((f) => !f.archived && f.kind !== "MEMBERSHIP" && (!f.private || mayPrivate));

/** A plain sentence for what is missing, or null when the request can be sent. */
export function requestProblem(d: RequestDraft, today: string): string | null {
  if (!d.fieldId) return "Pick what to ask for.";
  if (!d.note.trim()) return "Say why you need it, for example: Needed for the scholarship list.";
  if (d.note.trim().length > MAX_NOTE) return `The note is too long (${MAX_NOTE} letters at most).`;
  if (!d.everyone && !d.streamIds.length && !d.classIds.length) return "Choose who is asked.";
  if (d.until && d.until < today) return "The last day cannot be in the past.";
  if (d.until && d.until > addDays(today, 366)) return "The last day can be at most a year away.";
  return null;
}

/** "12 of 40 answered", or a plain line when the count is not for this reader. */
export const answeredText = (r: Pick<OfficeRequest, "asked" | "answered">) =>
  r.answered === null ? `${r.asked} asked` : `${r.answered} of ${r.asked} answered`;
export const percent = (answered: number | null, asked: number) => (answered === null || !asked ? 0 : Math.round((answered / asked) * 100));

/** Open, closed by the office, or ended on its last day. */
export const statusOf = (r: Pick<OfficeRequest, "open" | "closedAt">) => (r.open ? "Open" : r.closedAt ? "Closed" : "Ended");

/** Which controls the person has. The server decides again on every call. */
export const requestPowers = (keys: string[] | null) => ({
  ask: !!keys?.includes("notices.manage"),
  makeField: !!keys?.includes("students.settings"),
  seePrivate: !!keys?.includes("students.contacts"),
});

/**
 * "See answers" opens the Students list with the asked field as a column. Only for someone
 * who may open that list, and, for a private field, see contact details (the server holds
 * the same line: without it the answers are not sent).
 */
export const answersReachable = (field: { private: boolean }, seePrivate: boolean, routes: readonly string[]) =>
  routes.includes("students") && (seePrivate || !field.private);

/** A page of the not-answered list, as paged rows: the last row carries where the next page starts ("" when there is none). */
export const missingRows = (id: string, rows: MissingRow[], next: string | null) =>
  rows.map((r, i) => ({ ...r, id: `${id}:${r.rollNo}`, cursor: i === rows.length - 1 ? (next ?? "") : undefined }));
