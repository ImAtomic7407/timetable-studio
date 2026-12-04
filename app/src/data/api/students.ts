/**
 * Students, their classes and their sign-ins, as the server states them.
 * Students only exist on the server (there is no mock copy), so this talks to
 * the API directly. Screens import the types from here and nothing else.
 */
import type { StoredValue } from "@core";
import { apiBlob, apiRequest } from "./apiClient";
import type { FieldValues, StudentMembership } from "./studentFields";

export type StudentStatus = "ACTIVE" | "LEFT" | "PASSED_OUT";

export type StudentAccount = {
  username: string;
  isActive: boolean;
  lastLoginAt: string | null;
  hasCard: boolean;
};

/** What is kept about a student besides their class. Only sent to those allowed to see contacts; null otherwise. */
export type StudentDetails = {
  phone: string | null;
  email: string | null;
  fatherPhone: string | null;
  motherPhone: string | null;
  bloodGroup: string | null;
  address: string | null;
  /** Shown to the teacher with the photo when the student's code is scanned. */
  fatherName: string | null;
  /** "YYYY-MM-DD". */
  dateOfBirth: string | null;
};
export type DetailKey = keyof StudentDetails;
export const DETAIL_KEYS: DetailKey[] = ["fatherName", "phone", "email", "fatherPhone", "motherPhone", "bloodGroup", "address", "dateOfBirth"];
export const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;

export type Student = {
  id: string;
  rollNo: string;
  admissionYear: number;
  serial: number;
  name: string;
  status: StudentStatus;
  statusOn: string | null;
  statusReason: string | null;
  sectionId: string;
  streamCode: string;
  stream: string;
  year: number;
  section: string;
  classId: string | null;
  className: string | null;
  retired: boolean;
  account: StudentAccount | null;
  details: StudentDetails | null;
  /** The answers to the fields staff added, by field id, in stored form. Private ones only reach those who may see contact details. */
  fields: Record<string, StoredValue>;
  memberships: StudentMembership[];
};

export type ClassLetter = { id: string; label: string; className: string | null; retired: boolean; students: number };
export type ClassYear = { year: number; sections: ClassLetter[] };
export type ClassStream = { code: string; name: string; years: ClassYear[] };

export type StatusFilter = "active" | "left" | "passed" | "all";
/** "roll", "name", "joined", or the id of a field staff added. */
export type StudentSort = string;

export type StudentQuery = {
  stream?: string;
  year?: number | null;
  sectionId?: string;
  /** The class letter, "A". */
  section?: string;
  /** The year they joined. */
  admissionYear?: number | null;
  q?: string;
  status?: StatusFilter;
  /** Roll number (default), name, or year joined (newest first). */
  sort?: StudentSort;
  /** Which way a field column sorts. */
  dir?: "asc" | "desc";
  /** Narrowing by the fields staff added: field id to an option id, "yes", "no", "empty" or "waiting". */
  cf?: Record<string, string>;
  before?: string | null;
  limit?: number;
};

/** What an admin sees about a card: whether there is one, and whether it can be shown again. */
export type CardStatus = {
  hasCredential: boolean;
  issuedAt: string | null;
  lastUsedAt: string | null;
  canShow: boolean;
};

export type IssuedCard = { credentialId: string; payload: string; cardCode: string; issuedAt: string | null };

/** One line of a class list. A roll number is sent only for students who already have one; otherwise the server makes it. */
export type ImportRow = Partial<StudentDetails> & { rollNo?: string; name: string; stream: string; year: number; section: string };
export type ImportResult = {
  added: number;
  skipped: { row: number; rollNo: string; reason: string }[];
  /** The roll number given to each row that went in. */
  made: { row: number; rollNo: string }[];
};

const json = (body: unknown) => JSON.stringify(body);

/** The narrowing part of a query, the same for the list and its count. */
function filterParams(query: StudentQuery): URLSearchParams {
  const p = new URLSearchParams();
  if (query.stream) p.set("stream", query.stream);
  if (query.year != null) p.set("year", String(query.year));
  if (query.sectionId) p.set("sectionId", query.sectionId);
  if (query.section) p.set("section", query.section);
  if (query.admissionYear != null) p.set("admissionYear", String(query.admissionYear));
  if (query.q) p.set("q", query.q);
  if (query.status) p.set("status", query.status);
  for (const [id, v] of Object.entries(query.cf ?? {})) p.append("cf", `${id}:${v}`);
  return p;
}

export function listStudents(query: StudentQuery): Promise<Student[]> {
  const p = filterParams(query);
  if (query.sort) p.set("sort", query.sort);
  if (query.sort && query.dir) p.set("dir", query.dir);
  if (query.before) p.set("before", query.before);
  p.set("limit", String(query.limit ?? 50));
  return apiRequest<Student[]>(`/api/students?${p}`);
}

/** How many students the same narrowing finds in all: the number above the table. */
export const countStudents = (query: StudentQuery) =>
  apiRequest<{ total: number }>(`/api/students/count?${filterParams(query)}`).then((r) => r.total);

export const classCatalogue = () => apiRequest<ClassStream[]>("/api/students/classes");

/** The years students joined in, as the server holds them: what the Joined filter offers. */
export const joinedYears = () => apiRequest<{ admissionYears: number[] }>("/api/students/facets").then((r) => r.admissionYears);

/** No roll number: the server makes it from the year joined and the stream. */
export const addStudent = (b: Partial<StudentDetails> & { name: string; sectionId: string; admissionYear?: number; fields?: FieldValues }) =>
  apiRequest<Student>("/api/students", { method: "POST", body: json(b) });

/** Any of these can be changed later; a blank detail clears it. The roll number never changes. */
export const editStudent = (id: string, b: Partial<StudentDetails> & { name?: string; sectionId?: string; fields?: FieldValues }) =>
  apiRequest<Student>(`/api/students/${id}`, { method: "PATCH", body: json(b) });

/** One student's profile. `details` and `hasPhoto` are null for someone without the contacts permission. */
export type StudentProfile = {
  student: Student;
  hasPhoto: boolean | null;
  /** The classes they have been in, newest first. */
  placements: { className: string; fromDay: string; toDay: string | null; endReason: "MOVED" | "LEFT" | "PASSED_OUT" | null }[];
};
export const studentProfile = (id: string) => apiRequest<StudentProfile>(`/api/students/${encodeURIComponent(id)}/profile`);

/** The student's photo (needs the contacts permission); a 404 means there is none. */
export const studentPhoto = (id: string) => apiBlob(`/api/students/${id}/photo`);
/** Sent as the picture itself, already made small in the browser (`features/students/photo.ts`). */
export const setStudentPhoto = (id: string, photo: Blob) =>
  apiRequest<{ updatedAt: string }>(`/api/students/${id}/photo`, { method: "PUT", body: photo, headers: { "Content-Type": photo.type || "image/jpeg" } });
export const removeStudentPhoto = (id: string) => apiRequest<void>(`/api/students/${id}/photo`, { method: "DELETE" });

/** A student's QR code as the server signs it (needs `students.accounts`; backend `services/studentPass.ts`). */
export type StudentPass = { studentId: string; rollNo: string; code: string };
export type PassCheck = {
  result: "good" | "old" | "unsigned" | "forged" | "unknown" | "not_a_code";
  student: { studentId: string; rollNo: string; name: string } | null;
};
/** At most 200 at a time, the most a page shows. */
export const studentCodes = (ids: string[]) =>
  apiRequest<StudentPass[]>(`/api/student-codes?ids=${encodeURIComponent(ids.join(","))}`);
export const checkStudentCode = (code: string) =>
  apiRequest<PassCheck>("/api/student-codes/check", { method: "POST", body: JSON.stringify({ code }) });
/** A new code for a lost or shared card; the old one stops working at once. */
export const renewStudentCode = (id: string) =>
  apiRequest<StudentPass>(`/api/student-codes/${id}/renew`, { method: "POST" });

export const setStudentStatus = (
  id: string,
  b: { status: StudentStatus; on?: string; reason?: string; sectionId?: string },
) => apiRequest<Student>(`/api/students/${id}/status`, { method: "POST", body: json(b) });

export const importStudents = (students: ImportRow[], opts: { allowSameName?: boolean } = {}) =>
  apiRequest<ImportResult>("/api/students/import", { method: "POST", body: json({ students, ...opts }) });

// ---- sign-ins (behind `students.accounts`) --------------------------------

const acc = (id: string) => `/api/student-accounts/${id}`;

export const studentCardStatus = (id: string) =>
  apiRequest<CardStatus & { hasAccount: boolean }>(`${acc(id)}/qr`);

export const studentCard = (id: string) =>
  apiRequest<{ card: IssuedCard | null }>(`${acc(id)}/qr/card`).then((r) => r.card);

export const issueStudentCard = (id: string) =>
  apiRequest<IssuedCard>(`${acc(id)}/qr`, { method: "POST" });

export const resetStudentPassword = (id: string) =>
  apiRequest<{ username: string; password: string }>(`${acc(id)}/reset-password`, { method: "POST" });

/**
 * Opens the student's own view. The server notes who looked and when, and hands
 * back a short sign-in as that student (30 min) that the view reads with. The
 * staff session stays in place; closing the view ends the short one.
 */
export const viewAsStudent = (id: string) =>
  apiRequest<{ token: string; user: { name: string; username: string } }>(`${acc(id)}/view-as`, { method: "POST" });
