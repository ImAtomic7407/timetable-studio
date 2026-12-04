/**
 * What the screens do with the fields staff add to students: which ones a form
 * shows, how a stored answer becomes something to type in and back, what a list
 * column holds. What each kind accepts is `@core`'s `cleanValue`; nothing here
 * decides that, so the form can never disagree with the server.
 */
import { cleanValue, formatValue, HEADING_KINDS, type FieldKind, type StoredValue } from "@core";
import type { FieldValues, StudentField } from "../../data/api/studentFields";
import type { Student } from "../../data/api/students";

/** What a form holds for one field: text as typed, "yes" / "no" / "", or the chosen option ids. */
export type Draft = string | string[];
export type Drafts = Record<string, Draft>;

const byOrder = (a: StudentField, b: StudentField) => a.order - b.order;

/** Fields in the order staff set; archived ones last. */
export const inOrder = (fields: StudentField[]) => [...fields].sort(byOrder);

/** The fields a student's form asks for: custom, active, not a club, and private ones only for those who may see them. */
export function formFields(fields: StudentField[], canContacts: boolean): StudentField[] {
  return inOrder(fields).filter((f) => !f.builtIn && !f.archived && f.kind !== "MEMBERSHIP" && (canContacts || !f.private));
}

/** The clubs a student can be put in. */
export const clubFields = (fields: StudentField[], canContacts: boolean) =>
  inOrder(fields).filter((f) => !f.archived && f.kind === "MEMBERSHIP" && (canContacts || !f.private));

/**
 * The fields that are columns of the list, in order: those set to show, built-in details
 * included (Phone has a column of its own), plus `also` (the field a request on the
 * notice board asked for), so its answers can be seen.
 */
export const listFields = (fields: StudentField[], canContacts: boolean, also?: string | null) =>
  inOrder(fields).filter((f) => !f.archived && f.builtIn !== "phone" && (f.showInList || f.id === also) && (canContacts || !f.private));

/** A stored answer as something to type in: the same words the list shows. */
function draftOf(field: StudentField, stored: StoredValue | undefined): Draft {
  if (stored === undefined || stored === null) return field.kind === "CHOICE" ? [] : "";
  if (field.kind === "CHOICE") return Array.isArray(stored) ? stored : [String(stored)];
  if (field.kind === "YES_NO") return stored === true ? "yes" : stored === false ? "no" : "";
  return formatValue(field, stored);
}

/** What the form starts with: the student's answers, or blanks. */
export function draftsFor(fields: StudentField[], student?: Pick<Student, "fields">): Drafts {
  const out: Drafts = {};
  for (const f of fields) out[f.id] = draftOf(f, student?.fields?.[f.id]);
  return out;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Check what was filled in and give back only what changed (for a new student,
 * everything that was filled). The first answer that breaks a rule comes back
 * as a plain sentence naming the field.
 */
export function valuesToSend(
  fields: StudentField[], drafts: Drafts, student?: Pick<Student, "fields">,
): { values: FieldValues } | { error: string } {
  const values: FieldValues = {};
  for (const f of fields) {
    const held = student?.fields?.[f.id] ?? null;
    const cleaned = cleanValue(f, drafts[f.id] ?? "", { held });
    if ("error" in cleaned) return { error: cleaned.error };
    if (cleaned.value === null && f.required && (!student || held !== null)) return { error: `${f.label} must be filled in` };
    if (!same(cleaned.value, held)) values[f.id] = cleaned.value;
  }
  return { values };
}

/** The list cell: confirmed clubs for a club, the formatted answer for the rest. */
export function cellText(field: StudentField, student: Pick<Student, "fields" | "memberships">): string {
  if (field.kind === "MEMBERSHIP") {
    const ids = (student.memberships ?? []).filter((m) => m.fieldId === field.id && m.state === "CONFIRMED").map((m) => m.optionId);
    return formatValue(field, ids);
  }
  return formatValue(field, student.fields?.[field.id]);
}

/** Clubs asked for and not yet confirmed, by name. */
export function waitingText(field: StudentField, student: Pick<Student, "memberships">): string[] {
  return (student.memberships ?? [])
    .filter((m) => m.fieldId === field.id && m.state === "REQUESTED")
    .map((m) => field.options.find((o) => o.id === m.optionId)?.label ?? "a club");
}

/** What a column heading's list offers for this field. Only kinds with a short list of answers get one. */
export function headingChoices(field: StudentField): { value: string; text: string }[] {
  if (!(HEADING_KINDS as readonly FieldKind[]).includes(field.kind)) return [];
  if (field.kind === "YES_NO") return [{ value: "yes", text: "Yes" }, { value: "no", text: "No" }];
  const options = field.options.filter((o) => !o.archived).map((o) => ({ value: o.id, text: o.label }));
  return field.kind === "MEMBERSHIP" ? [...options, { value: "waiting", text: "Waiting for confirmation" }] : options;
}

/** The words for a narrowing on a field, for the chip above the table. */
export function headingChipText(field: StudentField, value: string): string {
  const hit = headingChoices(field).find((c) => c.value === value);
  return `${field.label}: ${hit?.text ?? value}`;
}

/** Ready reasons for confirming or declining a club request: one tap each, never typed. */
export const CONFIRM_REASONS = ["Paid at the office", "Approved by the club teacher", "Documents seen"] as const;
export const DECLINE_REASONS = ["Club is full", "Not eligible", "Asked to be taken off"] as const;
export const END_REASONS = ["Left the club", "Asked to be taken off", "Not paid again"] as const;
