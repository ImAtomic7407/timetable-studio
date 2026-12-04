/**
 * The form behind "Add a field": what is typed or ticked for a field's rules and
 * its answers, turned into what the server takes (and back). What a kind accepts
 * is `@core`'s `checkRules`; this only reads the boxes, so the form and the server
 * cannot disagree about what a rule means.
 */
import {
  checkRules, FIELD_KIND_WORDS, FIELD_LIMITS, HEADING_KINDS, OPTION_KINDS, SEARCH_KINDS,
  type DateStyle, type FieldKind, type FieldRules, type TextChars,
} from "@core";
import type { FieldInput, FieldOption, StudentField } from "../../data/api/studentFields";

export type RuleForm = {
  chars: TextChars; maxLength: string; groups: string; groupWith: "space" | "dash"; capitals: boolean; lines: "one" | "several";
  places: string; lowest: string; highest: string;
  style: DateStyle; notFuture: boolean; notBefore: string;
  several: boolean; needsConfirm: boolean;
};

export const NO_RULES: RuleForm = {
  chars: "any", maxLength: "", groups: "", groupWith: "space", capitals: false, lines: "one",
  places: "0", lowest: "", highest: "",
  style: "DD/MM/YYYY", notFuture: false, notBefore: "",
  several: false, needsConfirm: true,
};

/** One line each, so a person choosing a kind knows what they are getting. */
export const KIND_BLURB: Record<FieldKind, string> = {
  TEXT: "Words, a code or an ID number, with rules for the characters and how it is spaced",
  NUMBER: "A count or a mark, whole or with decimals, within limits you set",
  DATE: "A day, written the way you choose",
  CHOICE: "One or more answers from a short list you write",
  YES_NO: "A single yes or no",
  PHONE: "A 10-digit mobile number",
  EMAIL: "An email address",
  MEMBERSHIP: "Students join from a list, such as clubs. Staff can confirm each one first",
};

export const kindWord = (k: FieldKind) => FIELD_KIND_WORDS[k];
export const hasOptions = (k: FieldKind) => (OPTION_KINDS as readonly FieldKind[]).includes(k);
export const canFilterHeading = (k: FieldKind) => (HEADING_KINDS as readonly FieldKind[]).includes(k);
export const canSearch = (k: FieldKind) => (SEARCH_KINDS as readonly FieldKind[]).includes(k);

const num = (s: string): number | null => (s.trim() === "" ? null : Number(s.replace(/,/g, "")));

/** The boxes as the rules object for this kind: only what that kind uses, only what differs from the default. */
export function rulesFromForm(kind: FieldKind, f: RuleForm): { rules: FieldRules } | { error: string } {
  const out: FieldRules = {};
  if (kind === "TEXT") {
    if (f.chars !== "any") out.chars = f.chars;
    const max = num(f.maxLength);
    if (max !== null) { if (!Number.isInteger(max)) return { error: "The longest answer must be a whole number" }; out.maxLength = max; }
    if (f.groups.trim()) {
      const parts = f.groups.split(/[\s,]+/).filter(Boolean).map(Number);
      if (parts.some((n) => !Number.isInteger(n) || n < 1)) return { error: "Write the group sizes as whole numbers, like 4, 4, 4" };
      out.groups = parts;
      if (f.groupWith !== "space") out.groupWith = f.groupWith;
    }
    if (f.capitals) out.capitals = true;
    if (f.lines === "several") out.lines = "several";
  } else if (kind === "NUMBER") {
    const places = Number(f.places);
    if (places !== 0) out.places = places;
    for (const key of ["lowest", "highest"] as const) {
      const v = num(f[key]);
      if (v !== null) { if (!Number.isFinite(v)) return { error: `The ${key} number is not a number` }; out[key] = v; }
    }
  } else if (kind === "DATE") {
    if (f.style !== "DD/MM/YYYY") out.style = f.style;
    if (f.notFuture) out.notFuture = true;
    if (f.notBefore) out.notBefore = f.notBefore;
  } else if (kind === "CHOICE") {
    if (f.several) out.several = true;
  } else if (kind === "MEMBERSHIP") {
    if (f.several) out.several = true;
    if (!f.needsConfirm) out.needsConfirm = false;
  }
  const checked = checkRules(kind, out);
  return "error" in checked ? checked : { rules: out };
}

/** The boxes for a field's saved rules. */
export function formFromRules(rules: FieldRules | null | undefined): RuleForm {
  const r = rules ?? {};
  return {
    chars: r.chars ?? "any", maxLength: r.maxLength === undefined ? "" : String(r.maxLength),
    groups: r.groups?.join(", ") ?? "", groupWith: r.groupWith ?? "space", capitals: r.capitals ?? false, lines: r.lines ?? "one",
    places: String(r.places ?? 0), lowest: r.lowest === undefined ? "" : String(r.lowest), highest: r.highest === undefined ? "" : String(r.highest),
    style: r.style ?? "DD/MM/YYYY", notFuture: r.notFuture ?? false, notBefore: r.notBefore ?? "",
    several: r.several ?? false, needsConfirm: r.needsConfirm ?? true,
  };
}

/** One answer on offer, as the form holds it. `id` is empty until the server has made it. */
export type OptionForm = { key: string; id: string; label: string; capacity: string; archived: boolean };

let counter = 0;
export const blankOption = (label = ""): OptionForm => ({ key: `new-${++counter}`, id: "", label, capacity: "", archived: false });
export const optionForm = (o: FieldOption): OptionForm => ({ key: o.id, id: o.id, label: o.label, capacity: o.capacity === null ? "" : String(o.capacity), archived: o.archived });

/** Seats as the server takes them: a whole number of 1 or more, or none for no limit. */
export function seats(text: string): number | null | "bad" {
  if (text.trim() === "") return null;
  const n = Number(text);
  return Number.isInteger(n) && n >= 1 && n <= 100000 ? n : "bad";
}

/** What the form holds for a field, checked as a whole. The first thing wrong comes back as a plain sentence. */
export type FieldForm = {
  label: string; kind: FieldKind; rules: RuleForm; options: OptionForm[];
  showInList: boolean; inHeading: boolean; searchable: boolean; required: boolean; private: boolean; onCard: boolean;
};

export function formFromField(f: StudentField): FieldForm {
  return {
    label: f.label, kind: f.kind, rules: formFromRules(f.rules), options: f.options.map(optionForm),
    showInList: f.showInList, inHeading: f.inHeading, searchable: f.searchable, required: f.required, private: f.private, onCard: f.onCard,
  };
}

export const newFieldForm = (): FieldForm => ({
  label: "", kind: "TEXT", rules: NO_RULES, options: [],
  showInList: true, inHeading: true, searchable: false, required: false, private: false, onCard: false,
});

export function inputFromForm(f: FieldForm): { input: FieldInput } | { error: string } {
  const label = f.label.trim().replace(/\s+/g, " ");
  if (!label) return { error: "Give the field a name" };
  if (label.length > FIELD_LIMITS.label) return { error: `The name can be ${FIELD_LIMITS.label} letters at most` };
  const rules = rulesFromForm(f.kind, f.rules);
  if ("error" in rules) return rules;
  let options: FieldInput["options"];
  if (hasOptions(f.kind)) {
    const live = f.options.filter((o) => !o.archived);
    if (live.length === 0) return { error: f.kind === "MEMBERSHIP" ? "Add at least one club to choose from" : "Add at least one answer to choose from" };
    const seen = new Set<string>();
    options = [];
    for (const o of live) {
      const text = o.label.trim().replace(/\s+/g, " ");
      if (!text) return { error: "Every answer needs a name. Remove the empty one." };
      if (seen.has(text.toLowerCase())) return { error: `“${text}” is on the list twice` };
      seen.add(text.toLowerCase());
      const cap = f.kind === "MEMBERSHIP" ? seats(o.capacity) : null;
      if (cap === "bad") return { error: `Seats for “${text}” must be a whole number, or empty for no limit` };
      options.push({ label: text, capacity: cap });
    }
  }
  return {
    input: {
      label, kind: f.kind, rules: rules.rules,
      showInList: f.showInList, inHeading: canFilterHeading(f.kind) && f.inHeading, searchable: canSearch(f.kind) && f.searchable,
      required: f.required, private: f.private, onCard: f.onCard, options,
    },
  };
}

/** A field as the preview and the "try it" box need it: the form as if it were already saved. */
export function previewField(f: FieldForm): StudentField | null {
  const rules = rulesFromForm(f.kind, f.rules);
  if ("error" in rules) return null;
  return {
    id: "preview", builtIn: null, label: f.label.trim() || "Field name", kind: f.kind, rules: rules.rules, order: 0,
    showInList: f.showInList, inHeading: f.inHeading, searchable: f.searchable, required: f.required, private: f.private, onCard: f.onCard,
    archived: false, version: 0,
    options: f.options.filter((o) => o.label.trim()).map((o, i) => ({
      id: o.key, label: o.label.trim(), order: i, capacity: seats(o.capacity) === "bad" ? null : (seats(o.capacity) as number | null), archived: o.archived,
    })),
  };
}

/** What the settings table says about who sees a field. */
/** The date of birth is the sign-in check on a new phone, so it can never be shown on the card. */
export const canGoOnCard = (f: { builtIn?: string | null }) => f.builtIn !== "dateOfBirth";

export const seenBy = (f: Pick<StudentField, "private">) => (f.private ? "Contact details only" : "Everyone");

/** How many fields and list columns are in use, against the limits. */
export function capacity(fields: StudentField[]) {
  const active = fields.filter((f) => !f.archived);
  return {
    fields: active.length, listColumns: active.filter((f) => f.showInList).length,
    fieldsFull: active.length >= FIELD_LIMITS.activeFields, columnsFull: active.filter((f) => f.showInList).length >= FIELD_LIMITS.listColumns,
  };
}
