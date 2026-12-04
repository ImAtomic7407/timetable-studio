/**
 * Student fields (the details staff add to every student) and memberships
 * (clubs a student belongs to), as the server states them. Which kinds exist and
 * what each accepts lives in `@core` so the screens and the server agree.
 */
import type { FieldKind, FieldRules, StoredValue } from "@core";
import { apiRequest } from "./apiClient";

export type FieldOption = { id: string; label: string; order: number; capacity: number | null; archived: boolean };

export type StudentField = {
  id: string;
  /** One of the six contact details the system always had. Only list, order and "must be filled" can change. */
  builtIn: string | null;
  label: string;
  kind: FieldKind;
  rules: FieldRules | null;
  order: number;
  showInList: boolean;
  /** A filter list in the column heading (choice, yes / no, club only). */
  inHeading: boolean;
  /** The search box looks in it. */
  searchable: boolean;
  required: boolean;
  /** Only those who may see contact details see the answers. */
  private: boolean;
  /** Shown on the student's own card (never the date of birth). */
  onCard: boolean;
  archived: boolean;
  version: number;
  options: FieldOption[];
};

/** What a field holds across the students: shown beside each field in settings. */
export type FieldUsage = { filled: number; misfits: number; perOption: Record<string, number> };

export type MembershipState = "REQUESTED" | "CONFIRMED" | "DECLINED" | "ENDED";
export type StudentMembership = { id: string; fieldId: string; optionId: string; state: MembershipState };

/** A request waiting for staff, with enough about the student to act on it. */
export type PendingMembership = StudentMembership & {
  studentId: string;
  studentName: string;
  rollNo: string;
  fieldLabel: string;
  optionLabel: string;
  requestedAt: string;
};

/** What goes in when a field is made or changed. Kind-specific rules are `rules`; only the keys that kind allows. */
export type FieldInput = {
  label: string;
  kind: FieldKind;
  rules: FieldRules | null;
  showInList: boolean;
  inHeading: boolean;
  searchable: boolean;
  required: boolean;
  private: boolean;
  onCard: boolean;
  /** For a choice or club, the answers on offer when the field is made. */
  options?: { label: string; capacity: number | null }[];
};

export type FieldPatch = Partial<Omit<FieldInput, "kind" | "options">> & { version: number };

/** What a student's form sends: the field's id and what to keep; null clears it. */
export type FieldValues = Record<string, StoredValue | null>;

const json = (body: unknown) => JSON.stringify(body);
const base = "/api/student-fields";

export const listStudentFields = (archived = false) =>
  apiRequest<StudentField[]>(`${base}${archived ? "?archived=1" : ""}`);

export const studentFieldUsage = (id: string) => apiRequest<FieldUsage>(`${base}/${id}/usage`);

export const addStudentField = (b: FieldInput) =>
  apiRequest<StudentField>(base, { method: "POST", body: json(b) });

export const changeStudentField = (id: string, b: FieldPatch) =>
  apiRequest<StudentField & { misfits?: number }>(`${base}/${id}`, { method: "PATCH", body: json(b) });

export const orderStudentFields = (ids: string[]) =>
  apiRequest<StudentField[]>(`${base}/order`, { method: "POST", body: json({ ids }) });

export const archiveStudentField = (id: string) => apiRequest<StudentField>(`${base}/${id}/archive`, { method: "POST" });
export const restoreStudentField = (id: string) => apiRequest<StudentField>(`${base}/${id}/restore`, { method: "POST" });
export const deleteStudentField = (id: string) => apiRequest<void>(`${base}/${id}`, { method: "DELETE" });

export const addFieldOption = (id: string, b: { label: string; capacity?: number | null }) =>
  apiRequest<StudentField>(`${base}/${id}/options`, { method: "POST", body: json(b) });

export const changeFieldOption = (id: string, optionId: string, b: { label?: string; capacity?: number | null; archived?: boolean }) =>
  apiRequest<StudentField>(`${base}/${id}/options/${optionId}`, { method: "PATCH", body: json(b) });

export const orderFieldOptions = (id: string, ids: string[]) =>
  apiRequest<StudentField>(`${base}/${id}/options/order`, { method: "POST", body: json({ ids }) });

// ---- memberships --------------------------------------------------------------------

export const listPendingMemberships = (query: { fieldId?: string; before?: string | null } = {}) => {
  const p = new URLSearchParams({ state: "REQUESTED" });
  if (query.fieldId) p.set("fieldId", query.fieldId);
  if (query.before) p.set("before", query.before);
  return apiRequest<MembershipRow[]>(`/api/memberships?${p}`).then((rows) => rows.map((r): PendingMembership => ({
    id: r.id, fieldId: r.fieldId, optionId: r.optionId, state: r.state,
    studentId: r.studentId, studentName: r.name, rollNo: r.rollNo, fieldLabel: r.field, optionLabel: r.option, requestedAt: r.requestedAt,
  })));
};

/** A membership as the server sends it (see `docs/design-student-fields.md`). */
type MembershipRow = {
  id: string; studentId: string; rollNo: string; name: string; fieldId: string; field: string; optionId: string; option: string;
  state: MembershipState; requestedAt: string;
};

/** How many requests wait, for the line on the Students page. */
export const countPendingMemberships = () =>
  apiRequest<{ total: number }>("/api/memberships/count?state=REQUESTED").then((r) => r.total);

export const requestMembership = (studentId: string, optionId: string) =>
  apiRequest<StudentMembership>("/api/memberships", { method: "POST", body: json({ studentId, optionId }) });

/** `note` is the ready reason the staff member tapped, with anything they added. */
export const confirmMembership = (id: string, note?: string) =>
  apiRequest<StudentMembership>(`/api/memberships/${id}/confirm`, { method: "POST", body: json({ note }) });
export const declineMembership = (id: string, note?: string) =>
  apiRequest<StudentMembership>(`/api/memberships/${id}/decline`, { method: "POST", body: json({ note }) });
export const endMembership = (id: string, note?: string) =>
  apiRequest<StudentMembership>(`/api/memberships/${id}/end`, { method: "POST", body: json({ note }) });
