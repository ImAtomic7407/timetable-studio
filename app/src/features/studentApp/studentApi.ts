import { API_URL } from "../../data/api/backendConfig";
import { apiBlob, apiRequest, ApiError } from "../../data/api/apiClient";
import { withKeptFile } from "../../native/keptFiles";
import type { FileOut } from "../files/types";
import type { Notices } from "../ops/leaveApi";
import type { Mine } from "../notifications/notifyControls";
import type { MyLibrary } from "../library/library";

/** One period of the student's class, as the server sends it. */
export type Period = {
  period: number; start: string; end: string;
  subjectName: string; kind: string; teacherName: string; roomName: string;
};
export type TodayClass = Period & {
  /** Who is taking it instead today, if the teacher is away. */
  cover: string | null;
  /** The student's own mark: present, absent, a register still open, or none yet. */
  mark: "present" | "absent" | "open" | null;
  markedAt: string | null;
};
export type Homework = {
  id: string; className: string; subjectName: string; title: string; details: string;
  dueDate: string; dueAt: string; open: boolean; teacherName: string; createdAt: string; updatedAt: string;
  /** The files the teacher attached, in their order; an older reply has none. */
  files?: FileOut[];
};
export type NoticeTo = { kind: "stream" | "class"; id: string; name: string };
export type Notice = {
  id: string; title: string; body: string; until: string | null; everyone: boolean; byTeacher: boolean;
  authorName: string; to: NoticeTo[]; createdAt: string; updatedAt: string;
};
export type MaterialItem = {
  id: string; title: string; note: string; teacherName: string; updatedAt: string;
  /** Every file of the post with its own caption, in the teacher's order. */
  files: FileOut[];
};
/** Which post a file belongs to: study material or homework. */
export type PostRef = { area: "material" | "homework"; id: string };
/** `inline` opens a PDF or picture in the page; `preview` asks for a picture's small copy. */
export type FileHow = { inline?: boolean; preview?: boolean };
export type SubjectCount = { subject: string; present: number; total: number };
/** One week (Monday to Sunday) or one month of the student's classes. */
export type Span = { from: string; to: string; present: number; total: number };
export type StudentHome = {
  today: string;
  now: string;
  me: {
    name: string; rollNo: string; className: string; stream: string; year: number; letter: string;
    phone: string | null; email: string | null; fatherName: string | null; hasPhoto: boolean;
    /** The details the office put on the card that have an answer, already worded, in settings order. */
    fields: { label: string; value: string }[];
  };
  /** How many requests from the office are still waiting for an answer. */
  requests: number;
  grid: { periods: { n: number; start: string; end: string }[]; lunchAfter: number };
  todayClasses: TodayClass[];
  week: { day: string; periods: Period[] }[];
  attendance: { present: number; total: number; bySubject: SubjectCount[]; weeks: Span[]; months: Span[] };
  homework: { open: Homework[]; past: Homework[] };
  notices: Notice[];
  material: { subject: string; items: MaterialItem[] }[];
};
export type AttendanceRow = {
  date: string; period: number; startsAt: string; endsAt: string; subjectName: string; teacherName: string;
  present: boolean; markedAt: string | null; cursor: string;
  /** The register is still being taken (missing in an older kept copy). */
  open?: boolean;
};

/** A teacher a student may write to: only a reference, never a phone or email. */
export type DoubtTeacher = { ref: string; name: string; subjects: string[] };
export type DoubtThread = {
  id: string; ref: string; teacherName: string; subjects: string[]; last: string; lastAt: string;
  unread: boolean; canWrite: boolean; paused: boolean;
};
/** While staff are viewing as the student the server sends counts only. */
export type DoubtList = {
  teachers: DoubtTeacher[]; threads: DoubtThread[];
  viewing?: boolean; counts?: { threads: number; unread: number };
};
export type DoubtMessage = { id: string; mine: boolean; text: string; at: string };
export type DoubtConversation = {
  id: string; ref: string; teacherName: string; subjects: string[]; canWrite: boolean; paused: boolean; messages: DoubtMessage[];
};
export type RequestField = {
  label: string; kind: "TEXT" | "NUMBER" | "DATE" | "CHOICE" | "YES_NO" | "PHONE" | "EMAIL" | "MEMBERSHIP";
  rules: Record<string, unknown> | null; options: { id: string; label: string; archived?: boolean }[];
};
export type FieldRequest = {
  id: string; note: string; until: string | null; field: RequestField; value: unknown; answered: boolean;
  /** The office needs this answered before anything else is shown. */
  mandatory?: boolean;
};

export type StudentApi = {
  home: () => Promise<StudentHome>;
  doubts: () => Promise<DoubtList>;
  doubt: (id: string) => Promise<DoubtConversation>;
  /** Write to a teacher by reference; the first message makes the thread. */
  sendDoubt: (ref: string, text: string) => Promise<DoubtConversation>;
  requests: () => Promise<{ requests: FieldRequest[] }>;
  answerRequest: (id: string, value: unknown) => Promise<unknown>;
  /** The student's own photo, or null when none was added. */
  photo: () => Promise<Blob | null>;
  /** The signed QR code, shown only to the student themselves. */
  card: () => Promise<{ code: string }>;
  attendance: (q: { before?: string; subject?: string; limit?: number }) => Promise<{ rows: AttendanceRow[] }>;
  /** One file of a post (or its small copy). */
  file: (post: PostRef, fileId: string, how?: FileHow) => Promise<Blob>;
  /** The bell: what the college told this student. */
  bell: () => Promise<Notices>;
  readBell: (id: string) => Promise<Notices>;
  readAllBell: () => Promise<Notices>;
  /** Settings › Notifications: which kinds reach the student, and which they switched off. */
  notifyKinds: () => Promise<Mine>;
  mute: (category: string, muted: boolean) => Promise<Mine>;
  /** The student's own library hours: this month, the pace, the last days. */
  library: () => Promise<MyLibrary>;
};

const NOTIFY = "/api/student/notifications";
const postJson = (body: unknown = {}) => ({ method: "POST", body: JSON.stringify(body) });

const attendancePath = (q: { before?: string; subject?: string; limit?: number }) => {
  const p = new URLSearchParams();
  if (q.before) p.set("before", q.before);
  if (q.subject) p.set("subject", q.subject);
  if (q.limit) p.set("limit", String(q.limit));
  const s = p.toString();
  return `/api/student/attendance${s ? `?${s}` : ""}`;
};
export function filePath(post: PostRef, fileId: string, how: FileHow = {}): string {
  const q = new URLSearchParams();
  if (how.inline) q.set("inline", "1");
  if (how.preview) q.set("preview", "1");
  const s = q.toString();
  return `/api/student/${post.area}/${encodeURIComponent(post.id)}/files/${encodeURIComponent(fileId)}${s ? `?${s}` : ""}`;
}
/** What a kept copy is called: a picture's small copy apart from the picture. */
export const keptName = (fileId: string, how: FileHow = {}) => (how.preview ? `${fileId}:p` : fileId);

/** The student's own sign-in: the normal session. */
export const ownApi: StudentApi = {
  home: () => apiRequest<StudentHome>("/api/student/home"),
  attendance: (q) => apiRequest<{ rows: AttendanceRow[] }>(attendancePath(q)),
  doubts: () => apiRequest<DoubtList>("/api/student/doubts"),
  doubt: (id) => apiRequest<DoubtConversation>(`/api/student/doubts/${encodeURIComponent(id)}`),
  sendDoubt: (ref, text) => apiRequest<DoubtConversation>("/api/student/doubts", { method: "POST", body: JSON.stringify({ ref, text }) }),
  requests: () => apiRequest<{ requests: FieldRequest[] }>("/api/student/requests"),
  answerRequest: (id, value) => apiRequest<unknown>(`/api/student/requests/${encodeURIComponent(id)}`, { method: "POST", body: JSON.stringify({ value }) }),
  photo: async () => { try { return await apiBlob("/api/student/photo"); } catch (e) { if (e instanceof ApiError && e.status === 404) return null; throw e; } },
  card: () => apiRequest<{ code: string }>("/api/student/card"),
  // Own sign-in only: a file opened is kept sealed for later (never in "View as" below).
  file: (post, fileId, how) => withKeptFile(keptName(fileId, how), () => apiBlob(filePath(post, fileId, how))),
  bell: () => apiRequest<Notices>(NOTIFY),
  readBell: (id) => apiRequest<Notices>(`${NOTIFY}/${encodeURIComponent(id)}/read`, postJson()),
  readAllBell: () => apiRequest<Notices>(`${NOTIFY}/read-all`, postJson()),
  notifyKinds: () => apiRequest<Mine>(`${NOTIFY}/kinds`),
  mute: (category, muted) => apiRequest<Mine>(`${NOTIFY}/mutes/${encodeURIComponent(category)}`, { method: "PUT", body: JSON.stringify({ muted }) }),
  library: () => apiRequest<MyLibrary>("/api/student/library"),
};

/**
 * Staff looking at a student's screen ("View as"): a short sign-in of the
 * student's, held only here in memory. It never replaces the staff session,
 * never reaches local storage, and is ended when the view closes.
 */
export function viewApi(token: string): StudentApi & { end: () => Promise<void> } {
  const call = async (path: string, init?: RequestInit) => {
    const res = await fetch(`${API_URL}${path}`, { ...init, headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) {
      let msg = res.status === 401 ? "This view has timed out. Close it and open it again." : res.statusText;
      try { const b = await res.json() as { error?: { message?: string } }; if (res.status !== 401 && b.error?.message) msg = b.error.message; } catch { /* not JSON */ }
      throw new ApiError(msg, res.status, null, null);
    }
    return res;
  };
  return {
    home: async () => (await call("/api/student/home")).json() as Promise<StudentHome>,
    attendance: async (q) => (await call(attendancePath(q))).json() as Promise<{ rows: AttendanceRow[] }>,
    doubts: async () => (await call("/api/student/doubts")).json() as Promise<DoubtList>,
    doubt: async (id) => (await call(`/api/student/doubts/${encodeURIComponent(id)}`)).json() as Promise<DoubtConversation>,
    // Staff looking at a student's screen never write as the student.
    sendDoubt: () => Promise.reject(new ApiError("Doubts are private. You cannot write as a student.", 403, null, null)),
    requests: async () => (await call("/api/student/requests")).json() as Promise<{ requests: FieldRequest[] }>,
    answerRequest: () => Promise.reject(new ApiError("You cannot answer for a student.", 403, null, null)),
    photo: async () => { try { return await (await call("/api/student/photo")).blob(); } catch (e) { if (e instanceof ApiError && e.status === 404) return null; throw e; } },
    card: () => Promise.reject(new ApiError("The card is not shown while viewing as a student.", 403, null, null)),
    file: async (post, fileId, how) => (await call(filePath(post, fileId, how))).blob(),
    // Their bell and switches show; nothing is marked read or switched for them.
    bell: async () => (await call(NOTIFY)).json() as Promise<Notices>,
    readBell: () => Promise.reject(new ApiError("Nothing is marked read while viewing as a student.", 403, null, null)),
    readAllBell: () => Promise.reject(new ApiError("Nothing is marked read while viewing as a student.", 403, null, null)),
    notifyKinds: async () => (await call(`${NOTIFY}/kinds`)).json() as Promise<Mine>,
    mute: () => Promise.reject(new ApiError("You cannot change a student's notifications.", 403, null, null)),
    library: async () => (await call("/api/student/library")).json() as Promise<MyLibrary>,
    end: async () => { try { await call("/api/auth/logout", { method: "POST" }); } catch { /* it times out by itself */ } },
  };
}
