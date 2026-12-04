import { cleanValue, describeRules, type FieldDef } from "@core";
import type { FieldRequest } from "./studentApi";

/** What the student types into the box for one requested field: decided by the field's kind and rules. */
export type InputKind = "choice" | "choices" | "yesno" | "lines" | "text" | "number" | "date" | "phone" | "email" | "none";

export const asField = (r: FieldRequest): FieldDef => ({
  label: r.field.label, kind: r.field.kind, rules: (r.field.rules ?? null) as FieldDef["rules"],
  options: r.field.options,
});

export function inputKind(r: FieldRequest): InputKind {
  const rules = (r.field.rules ?? {}) as { several?: boolean; lines?: string };
  switch (r.field.kind) {
    case "CHOICE": return rules.several ? "choices" : "choice";
    case "YES_NO": return "yesno";
    case "TEXT": return rules.lines === "several" ? "lines" : "text";
    case "NUMBER": return "number";
    case "DATE": return "date";
    case "PHONE": return "phone";
    case "EMAIL": return "email";
    default: return "none";
  }
}

/** A plain sentence for a wrong answer (the same rules the server applies), or null when it fits. A blank answer is not an answer. */
export function answerProblem(r: FieldRequest, raw: string | string[], today?: string): string | null {
  if (inputKind(r) === "none") return `${r.field.label} cannot be answered here. Ask the office.`;
  const blank = Array.isArray(raw) ? raw.length === 0 : raw.trim() === "";
  if (blank) return `Please fill in ${r.field.label}`;
  const got = cleanValue(asField(r), raw, { today });
  return "error" in got ? got.error : null;
}
export const hintFor = (r: FieldRequest) => {
  const h = describeRules(asField(r));
  return h === "Any text." ? "" : h;
};

/** The last day, as a student reads it: "Answer by Fri 21 Nov", or nothing. */
export function askBy(until: string | null): string {
  if (!until) return "";
  return `Answer by ${new Date(`${until}T12:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}`;
}
/** Open requests, the one with the nearest last day first, those without a last day after. */
export const sortRequests = (list: FieldRequest[]) =>
  list.filter((r) => !r.answered).sort((a, b) => (a.until ?? "9999").localeCompare(b.until ?? "9999") || a.id.localeCompare(b.id));

/** What must be answered before the app opens: open, unanswered, mandatory; the oldest first (ids are made in time order). */
export const mustAnswerQueue = (list: FieldRequest[]) =>
  list.filter((r) => r.mandatory === true && !r.answered).sort((a, b) => a.id.localeCompare(b.id));

/** The date of birth question: the one answer the offline pass is built from. */
export const isBirthDate = (r: FieldRequest) => r.field.kind === "DATE" && r.field.label === "Date of birth";
