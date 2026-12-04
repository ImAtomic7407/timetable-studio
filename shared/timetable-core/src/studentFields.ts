/**
 * Student fields: the details staff add to every student themselves (text,
 * number, date, choice, yes/no, phone, email, club or membership).
 *
 * This is the ONE place that knows what each kind of field accepts, how a value
 * is stored and how it is shown. The server is the authority (it cleans every
 * value with `cleanValue` before writing); the app uses the same functions for
 * the live preview and early hints, so the two can never disagree.
 *
 * Values are stored bare and formatted on display: changing a display style or
 * a grouping never rewrites data. Nobody types a regular expression: the rules
 * are a fixed set of switches per kind, checked by `checkRules`.
 */

export const FIELD_KINDS = ["TEXT", "NUMBER", "DATE", "CHOICE", "YES_NO", "PHONE", "EMAIL", "MEMBERSHIP"] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];

/** The word the screens use for each kind. */
export const FIELD_KIND_WORDS: Record<FieldKind, string> = {
  TEXT: "Text",
  NUMBER: "Number",
  DATE: "Date",
  CHOICE: "Choice",
  YES_NO: "Yes / no",
  PHONE: "Phone",
  EMAIL: "Email",
  MEMBERSHIP: "Club or membership",
};

/** Limits shared by the server and the settings page. */
export const FIELD_LIMITS = {
  /** Active fields at most, built-ins included. */
  activeFields: 40,
  /** Fields shown as list columns at most. */
  listColumns: 6,
  label: 60,
  optionLabel: 60,
  options: 100,
  /** A text answer is never longer than this, whatever the rules say. */
  text: 1000,
  /** The note on a confirmation ("Paid at the office, receipt 412"). */
  note: 200,
} as const;

/** Kinds that may have a filter list in their column heading. */
export const HEADING_KINDS: readonly FieldKind[] = ["CHOICE", "YES_NO", "MEMBERSHIP"];
/** Kinds the search box may look in. */
export const SEARCH_KINDS: readonly FieldKind[] = ["TEXT", "PHONE", "EMAIL"];
/** Kinds whose answers are a list of options. */
export const OPTION_KINDS: readonly FieldKind[] = ["CHOICE", "MEMBERSHIP"];

export const TEXT_CHARS = ["letters", "digits", "both", "any"] as const;
export type TextChars = (typeof TEXT_CHARS)[number];

/** The fixed list of date styles. The stored value is always "2027-03-05". */
export const DATE_STYLES = ["DD/MM/YYYY", "DD-MM-YYYY", "D MMM YYYY", "YYYY-MM-DD"] as const;
export type DateStyle = (typeof DATE_STYLES)[number];

/**
 * The rules of a field. Which keys apply depends on the kind (see `RULE_KEYS`);
 * `checkRules` refuses the others.
 */
export type FieldRules = {
  // Text
  /** What the text may hold. "any" when left out. */
  chars?: TextChars;
  /** At most this many characters (as stored). */
  maxLength?: number;
  /** Shown in groups, like 4,4,4 for "1234 5678 9012". The stored text has no spaces or dashes and must fill the groups exactly. */
  groups?: number[];
  /** What goes between the groups. "space" when left out. */
  groupWith?: "space" | "dash";
  /** Kept in capitals. */
  capitals?: boolean;
  /** One line (default) or several. */
  lines?: "one" | "several";
  // Number
  /** Decimal places allowed, 0 to 4. 0 (a whole number) when left out. */
  places?: number;
  lowest?: number;
  highest?: number;
  // Date
  /** How the date is shown. "DD/MM/YYYY" when left out. */
  style?: DateStyle;
  notFuture?: boolean;
  /** Not before this day, "2020-06-01". */
  notBefore?: string;
  // Choice, club
  /** Several answers allowed (several clubs at once). One when left out. */
  several?: boolean;
  // Club
  /** A staff member confirms each request. True when left out. */
  needsConfirm?: boolean;
};

export const RULE_KEYS: Record<FieldKind, readonly (keyof FieldRules)[]> = {
  TEXT: ["chars", "maxLength", "groups", "groupWith", "capitals", "lines"],
  NUMBER: ["places", "lowest", "highest"],
  DATE: ["style", "notFuture", "notBefore"],
  CHOICE: ["several"],
  YES_NO: [],
  PHONE: [],
  EMAIL: [],
  MEMBERSHIP: ["several", "needsConfirm"],
};

export type FieldOptionDef = { id: string; label: string; archived?: boolean; capacity?: number | null };
/** What the functions here need to know about a field. The server's and the app's field objects both fit. */
export type FieldDef = { label: string; kind: FieldKind; rules?: FieldRules | null; options?: FieldOptionDef[] };

/**
 * A stored value: text (bare), a number, an ISO date "2027-03-05", yes/no, or
 * option ids. A club's answers are memberships, not values: they are never
 * cleaned here.
 */
export type StoredValue = string | number | boolean | string[];
export type Cleaned<T> = { value: T } | { error: string };

export type CleanContext = {
  /** Today, "2027-03-05", in the college's own time. The machine's date when left out. */
  today?: string;
  /** What the student holds now: an option that is no longer offered may be kept, never newly given. */
  held?: StoredValue | null;
};

const ok = <T>(value: T): Cleaned<T> => ({ value });
const bad = (error: string): Cleaned<never> => ({ error });
const isBlank = (raw: unknown) => raw === null || raw === undefined || (typeof raw === "string" && raw.trim() === "") || (Array.isArray(raw) && raw.length === 0);

// ---- Phone and email (the built-in details use these too) ------------------------------

/**
 * A mobile number as 10 digits starting 6 to 9. Spaces, dashes and a +91 or 0
 * in front are dropped; a 91 is cut only from a 12-digit number, a 0 only from
 * an 11-digit one, so a real number that happens to start 91 is never cut.
 */
export function cleanPhone(raw: string, label = "The phone number"): Cleaned<string> {
  let digits = raw.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length !== 10) return bad(`${label} must be a 10-digit mobile number, like 98765 43210 (this one has ${digits.length} digit${digits.length === 1 ? "" : "s"})`);
  if (!/^[6-9]/.test(digits)) return bad(`${label} must start with 6, 7, 8 or 9, as every Indian mobile number does`);
  return ok(digits);
}

export function cleanEmail(raw: string, label = "The email"): Cleaned<string> {
  const email = raw.trim().toLowerCase();
  if (email.length > 120 || !/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(email)) {
    return bad(`${label} does not look right. It should be like name@example.com`);
  }
  return ok(email);
}

/** "9876543210" as "98765 43210". */
export const formatPhone = (digits: string) => (/^\d{10}$/.test(digits) ? `${digits.slice(0, 5)} ${digits.slice(5)}` : digits);

// ---- Dates ------------------------------------------------------------------------------

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number, w = 2) => String(n).padStart(w, "0");

function realDate(y: number, m: number, d: number): string | null {
  if (!(y >= 1900 && y <= 2200 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** Read a typed date: the ISO form, day-month-year with / - . or spaces, or "5 Mar 2027". Never month-first. */
export function parseDate(raw: string): string | null {
  const t = raw.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (m) return realDate(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.\-\s](\d{1,2})[/.\-\s](\d{4})$/.exec(t);
  if (m) return realDate(+m[3], +m[2], +m[1]);
  m = /^(\d{1,2})[\s-]+([A-Za-z]{3,9})[\s,-]+(\d{4})$/.exec(t);
  if (m) {
    const month = MONTHS.findIndex((x) => x.toLowerCase() === m![2].slice(0, 3).toLowerCase());
    return month < 0 ? null : realDate(+m[3], month + 1, +m[1]);
  }
  return null;
}

/** "2027-03-05" in one of the fixed styles. */
export function formatDate(iso: string, style: DateStyle = "DD/MM/YYYY"): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const [, y, mo, d] = m;
  switch (style) {
    case "DD-MM-YYYY": return `${d}-${mo}-${y}`;
    case "D MMM YYYY": return `${Number(d)} ${MONTHS[Number(mo) - 1]} ${y}`;
    case "YYYY-MM-DD": return iso;
    default: return `${d}/${mo}/${y}`;
  }
}

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// ---- Text -------------------------------------------------------------------------------

/** Text with spaces and dashes taken out is stored for digit-only and grouped fields. */
const storesBare = (r: FieldRules) => Boolean(r.groups?.length) || r.chars === "digits";

/** The stored text cut into its groups: "123456789012" with 4,4,4 as "1234 5678 9012". */
export function groupText(text: string, groups: number[], groupWith: FieldRules["groupWith"] = "space"): string {
  const sep = groupWith === "dash" ? "-" : " ";
  const parts: string[] = [];
  let at = 0;
  for (const g of groups) {
    if (at >= text.length) break;
    parts.push(text.slice(at, at + g));
    at += g;
  }
  if (at < text.length) parts.push(text.slice(at));
  return parts.join(sep);
}

const CHAR_TEST: Record<Exclude<TextChars, "any">, { bare: RegExp; spaced: RegExp; says: string }> = {
  letters: { bare: /^[\p{L}\p{M}]+$/u, spaced: /^[\p{L}\p{M} .'-]+$/u, says: "letters only" },
  digits: { bare: /^\d+$/, spaced: /^\d+$/, says: "digits only" },
  both: { bare: /^[\p{L}\p{M}\d]+$/u, spaced: /^[\p{L}\p{M}\d ./-]+$/u, says: "letters and digits only" },
};

function cleanText(field: FieldDef, raw: string): Cleaned<string> {
  const r = field.rules ?? {};
  const several = r.lines === "several";
  let text = several
    ? raw.split(/\r?\n/).map((l) => l.trim().replace(/[^\S\n]+/g, " ")).filter(Boolean).join("\n")
    : raw.trim().replace(/\s+/g, " ");
  if (storesBare(r)) text = text.replace(/[\s-]/g, "");
  if (r.capitals) text = text.toUpperCase();
  if (r.chars && r.chars !== "any") {
    const t = CHAR_TEST[r.chars];
    if (!(storesBare(r) ? t.bare : t.spaced).test(text)) return bad(`${field.label} may hold ${t.says}`);
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(text)) return bad(`${field.label} holds a character that cannot be kept`);
  if (r.groups?.length) {
    const want = r.groups.reduce((a, b) => a + b, 0);
    if (text.length !== want) return bad(`${field.label} must be ${want} characters, like ${groupText(sample(r, want), r.groups, r.groupWith)}`);
  }
  const max = Math.min(r.maxLength ?? FIELD_LIMITS.text, FIELD_LIMITS.text);
  if (text.length > max) return bad(`${field.label} is too long (${max} characters at most)`);
  return ok(text);
}

function sample(r: FieldRules, n: number): string {
  const src = r.chars === "letters" ? "ABCDEFGHIJKLMNOPQRSTUVWXYZ" : "1234567890";
  let s = "";
  while (s.length < n) s += src;
  return s.slice(0, n);
}

// ---- Numbers ----------------------------------------------------------------------------

/** The largest number a field can hold (the column is 14 digits with 4 after the point). */
const NUMBER_LIMIT = 9_999_999_999;

function cleanNumber(field: FieldDef, raw: unknown): Cleaned<number> {
  const r = field.rules ?? {};
  const places = r.places ?? 0;
  const text = typeof raw === "number" ? String(raw) : String(raw).trim().replace(/[,\s]/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(text)) return bad(`${field.label} must be a number`);
  const n = Number(text);
  const decimals = text.includes(".") ? text.split(".")[1].replace(/0+$/, "").length : 0;
  if (!Number.isFinite(n) || Math.abs(n) > NUMBER_LIMIT) return bad(`${field.label} is too large`);
  if (decimals > places) return bad(places === 0 ? `${field.label} must be a whole number` : `${field.label} can have at most ${places} decimal places`);
  if (r.lowest !== undefined && n < r.lowest) return bad(`${field.label} must be at least ${r.lowest}`);
  if (r.highest !== undefined && n > r.highest) return bad(`${field.label} must be at most ${r.highest}`);
  return ok(n);
}

// ---- Choices ----------------------------------------------------------------------------

function cleanChoice(field: FieldDef, raw: unknown, held: StoredValue | null | undefined): Cleaned<string[]> {
  const options = field.options ?? [];
  const list = (Array.isArray(raw) ? raw : [raw]).map((x) => String(x).trim()).filter(Boolean);
  const had = new Set(Array.isArray(held) ? held : []);
  const ids: string[] = [];
  for (const item of list) {
    // An option id, or (for a typed answer or an imported sheet) the words of an option on offer.
    const o = options.find((x) => x.id === item) ?? options.find((x) => !x.archived && x.label.toLowerCase() === item.toLowerCase());
    if (!o) return bad(`"${item}" is not one of the answers for ${field.label}`);
    if (o.archived && !had.has(o.id)) return bad(`"${o.label}" is no longer offered for ${field.label}`);
    if (!ids.includes(o.id)) ids.push(o.id);
  }
  if (ids.length > 1 && !field.rules?.several) return bad(`${field.label} takes one answer`);
  return ok(ids);
}

function cleanYesNo(field: FieldDef, raw: unknown): Cleaned<boolean> {
  if (typeof raw === "boolean") return ok(raw);
  const t = String(raw).trim().toLowerCase();
  if (["yes", "y", "true", "1"].includes(t)) return ok(true);
  if (["no", "n", "false", "0"].includes(t)) return ok(false);
  return bad(`${field.label} must be yes or no`);
}

// ---- The three functions everyone uses ---------------------------------------------------

/**
 * Check and tidy what was typed (or sent) for one field. A blank answer is
 * `{ value: null }`: clear it. The error is a plain sentence naming the field.
 */
export function cleanValue(field: FieldDef, raw: unknown, ctx: CleanContext = {}): Cleaned<StoredValue | null> {
  if (isBlank(raw)) return ok(null);
  const r = field.rules ?? {};
  switch (field.kind) {
    case "TEXT":
      return typeof raw === "string" || typeof raw === "number" ? cleanText(field, String(raw)) : bad(`${field.label} must be text`);
    case "NUMBER":
      return typeof raw === "string" || typeof raw === "number" ? cleanNumber(field, raw) : bad(`${field.label} must be a number`);
    case "DATE": {
      if (typeof raw !== "string") return bad(`${field.label} must be a date`);
      const iso = parseDate(raw);
      const style = r.style ?? "DD/MM/YYYY";
      if (!iso) return bad(`${field.label} must be a date like ${formatDate("2027-03-05", style)}`);
      if (r.notFuture && iso > (ctx.today ?? localToday())) return bad(`${field.label} cannot be in the future`);
      if (r.notBefore && iso < r.notBefore) return bad(`${field.label} cannot be before ${formatDate(r.notBefore, style)}`);
      return ok(iso);
    }
    case "CHOICE":
      return cleanChoice(field, raw, ctx.held);
    case "YES_NO":
      return cleanYesNo(field, raw);
    case "PHONE":
      return typeof raw === "string" || typeof raw === "number" ? cleanPhone(String(raw), field.label) : bad(`${field.label} must be a phone number`);
    case "EMAIL":
      return typeof raw === "string" ? cleanEmail(raw, field.label) : bad(`${field.label} must be an email address`);
    case "MEMBERSHIP":
      return bad(`${field.label} is asked for and confirmed on its own, not typed in`);
  }
}

/** Does a value kept from before still fit the field's rules as they are now? Old values are kept either way. */
export function fitsRules(field: FieldDef, stored: StoredValue | null | undefined): boolean {
  if (stored === null || stored === undefined) return true;
  if (field.kind === "MEMBERSHIP") return true;
  // "Not in the future" is about the day it was typed, so it is not checked again here.
  return !("error" in cleanValue(field, stored, { held: stored, today: "9999-12-31" }));
}

/** A stored value as the screens show it. Empty text for no value. */
export function formatValue(field: FieldDef, stored: StoredValue | null | undefined): string {
  if (stored === null || stored === undefined || (Array.isArray(stored) && !stored.length)) return "";
  const r = field.rules ?? {};
  switch (field.kind) {
    case "TEXT":
      return r.groups?.length ? groupText(String(stored), r.groups, r.groupWith) : String(stored);
    case "NUMBER": {
      const n = Number(stored);
      return Number.isFinite(n) ? n.toFixed(Math.min(Math.max(r.places ?? 0, 0), 4)) : String(stored);
    }
    case "DATE":
      return formatDate(String(stored), r.style);
    case "YES_NO":
      return stored === true ? "Yes" : stored === false ? "No" : String(stored);
    case "PHONE":
      return formatPhone(String(stored));
    case "CHOICE":
    case "MEMBERSHIP": {
      const ids = Array.isArray(stored) ? stored : [String(stored)];
      return ids
        .map((id) => {
          const o = field.options?.find((x) => x.id === id);
          return !o ? "(unknown answer)" : o.archived ? `${o.label} (no longer offered)` : o.label;
        })
        .join(", ");
    }
    default:
      return String(stored);
  }
}

/** The field's rules in a plain sentence or two, for the form's hint and the settings table. */
export function describeRules(field: FieldDef): string {
  const r = field.rules ?? {};
  switch (field.kind) {
    case "TEXT": {
      const parts: string[] = [];
      if (r.chars && r.chars !== "any") parts.push(`${CHAR_TEST[r.chars].says[0].toUpperCase()}${CHAR_TEST[r.chars].says.slice(1)}.`);
      if (r.groups?.length) {
        const n = r.groups.reduce((a, b) => a + b, 0);
        parts.push(`${n} characters, shown as ${groupText(sample(r, n), r.groups, r.groupWith)}.`);
      } else if (r.maxLength) parts.push(`At most ${r.maxLength} characters.`);
      if (r.capitals) parts.push("Kept in capitals.");
      if (r.lines === "several") parts.push("Several lines allowed.");
      return parts.join(" ") || "Any text.";
    }
    case "NUMBER": {
      const places = r.places ?? 0;
      const kind = places === 0 ? "A whole number" : `A number with up to ${places} decimal place${places === 1 ? "" : "s"}`;
      const range = r.lowest !== undefined && r.highest !== undefined ? ` from ${r.lowest} to ${r.highest}`
        : r.lowest !== undefined ? `, at least ${r.lowest}`
        : r.highest !== undefined ? `, at most ${r.highest}` : "";
      return `${kind}${range}.`;
    }
    case "DATE": {
      const style = r.style ?? "DD/MM/YYYY";
      const parts = [`A date like ${formatDate("2027-03-05", style)}.`];
      if (r.notFuture) parts.push("Not in the future.");
      if (r.notBefore) parts.push(`Not before ${formatDate(r.notBefore, style)}.`);
      return parts.join(" ");
    }
    case "CHOICE":
      return r.several ? "Any number of answers from the list." : "One answer from the list.";
    case "YES_NO":
      return "Yes or no.";
    case "PHONE":
      return "A 10-digit mobile number, like 98765 43210.";
    case "EMAIL":
      return "An email address, like name@example.com.";
    case "MEMBERSHIP":
      return `${r.several ? "Several at once." : "One at a time."} ${r.needsConfirm === false ? "Joining needs no confirmation." : "Staff confirm each request."}`;
  }
}

// ---- Checking a field's own rules (when settings are saved) -----------------------------

const isInt = (v: unknown, lo: number, hi: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;

/**
 * Check the rules object sent for a field of this kind and give it back tidy:
 * unknown keys are refused, defaults filled in. The plain sentence names what
 * is wrong.
 */
export function checkRules(kind: FieldKind, rules: unknown): Cleaned<FieldRules> {
  if (!(FIELD_KINDS as readonly string[]).includes(kind)) return bad("That kind of field does not exist");
  if (rules === null || rules === undefined) rules = {};
  if (typeof rules !== "object" || Array.isArray(rules)) return bad("The rules must be a set of choices");
  const given = rules as Record<string, unknown>;
  const allowed = RULE_KEYS[kind];
  for (const k of Object.keys(given)) {
    if (given[k] === undefined || given[k] === null) continue;
    if (!(allowed as readonly string[]).includes(k)) return bad(`"${k}" is not a rule for a ${FIELD_KIND_WORDS[kind]} field`);
  }
  const has = (k: keyof FieldRules) => given[k] !== undefined && given[k] !== null;
  const flag = (k: keyof FieldRules): Cleaned<boolean | undefined> =>
    !has(k) ? ok(undefined) : typeof given[k] === "boolean" ? ok(given[k] as boolean) : bad(`"${k}" must be yes or no`);
  const out: FieldRules = {};

  switch (kind) {
    case "TEXT": {
      out.chars = has("chars") ? (given.chars as TextChars) : "any";
      if (!(TEXT_CHARS as readonly string[]).includes(out.chars)) return bad("The characters must be letters, digits, both or anything");
      if (has("maxLength")) {
        if (!isInt(given.maxLength, 1, FIELD_LIMITS.text)) return bad(`The longest answer must be from 1 to ${FIELD_LIMITS.text} characters`);
        out.maxLength = given.maxLength;
      }
      if (has("groups")) {
        const g = given.groups;
        if (!Array.isArray(g) || !g.length || g.length > 8 || !g.every((x) => isInt(x, 1, 20))) {
          return bad("Groups must be up to 8 numbers from 1 to 20, like 4,4,4");
        }
        const total = (g as number[]).reduce((a, b) => a + b, 0);
        if (out.maxLength !== undefined && total > out.maxLength) return bad(`The groups add up to ${total}, more than the longest answer (${out.maxLength})`);
        out.groups = [...(g as number[])];
        out.groupWith = has("groupWith") ? (given.groupWith as "space" | "dash") : "space";
        if (out.groupWith !== "space" && out.groupWith !== "dash") return bad("Groups are split by a space or a dash");
      } else if (has("groupWith")) {
        return bad("A split between groups needs the groups too");
      }
      const caps = flag("capitals");
      if ("error" in caps) return caps;
      if (caps.value) out.capitals = true;
      out.lines = has("lines") ? (given.lines as "one" | "several") : "one";
      if (out.lines !== "one" && out.lines !== "several") return bad("Lines must be one or several");
      if (out.lines === "several" && out.groups) return bad("Grouped text is one line");
      return ok(out);
    }
    case "NUMBER": {
      out.places = has("places") ? (given.places as number) : 0;
      if (!isInt(out.places, 0, 4)) return bad("Decimal places must be from 0 to 4");
      for (const k of ["lowest", "highest"] as const) {
        if (!has(k)) continue;
        const v = given[k];
        if (typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) > NUMBER_LIMIT) return bad(`The ${k} number must be a number`);
        out[k] = v;
      }
      if (out.lowest !== undefined && out.highest !== undefined && out.lowest > out.highest) return bad("The lowest number is above the highest");
      return ok(out);
    }
    case "DATE": {
      out.style = has("style") ? (given.style as DateStyle) : "DD/MM/YYYY";
      if (!(DATE_STYLES as readonly string[]).includes(out.style)) return bad(`The date style must be one of ${DATE_STYLES.join(", ")}`);
      const nf = flag("notFuture");
      if ("error" in nf) return nf;
      if (nf.value) out.notFuture = true;
      if (has("notBefore")) {
        const iso = typeof given.notBefore === "string" ? parseDate(given.notBefore) : null;
        if (!iso) return bad("The earliest date is not a date");
        out.notBefore = iso;
      }
      return ok(out);
    }
    case "CHOICE":
    case "MEMBERSHIP": {
      const sev = flag("several");
      if ("error" in sev) return sev;
      out.several = Boolean(sev.value);
      if (kind === "MEMBERSHIP") {
        const nc = flag("needsConfirm");
        if ("error" in nc) return nc;
        out.needsConfirm = nc.value ?? true;
      }
      return ok(out);
    }
    default:
      return ok(out);
  }
}
