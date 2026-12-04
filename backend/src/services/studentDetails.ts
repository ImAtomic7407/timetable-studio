import { cleanEmail as coreEmail, cleanPhone as corePhone, parseDate, type Cleaned } from "@core";
import { ValidationError } from "./errors.js";

/**
 * The personal details kept on a student: their own phone, email, father's and
 * mother's phones, blood group, address and father's name. This is the only place that checks
 * and tidies them, so what the database holds is always in one shape.
 *
 * Every detail is optional and can be changed or cleared later: sending an
 * empty text clears it, leaving it out leaves it as it is.
 */

export const DETAIL_KEYS = ["phone", "email", "fatherPhone", "motherPhone", "bloodGroup", "address", "fatherName", "dateOfBirth"] as const;
export type DetailKey = (typeof DETAIL_KEYS)[number];

/** What a person sends: any of the details, as text. */
export type DetailsIn = Partial<Record<DetailKey, string | null>>;
/** What is kept: tidy text, or null for "none". */
export type Details = Record<DetailKey, string | null>;

const LABEL: Record<DetailKey, string> = {
  phone: "The student's phone number",
  email: "The email",
  fatherPhone: "The father's phone number",
  motherPhone: "The mother's phone number",
  bloodGroup: "The blood group",
  address: "The address",
  fatherName: "The father's name",
  dateOfBirth: "Date of birth",
};

export const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;

/** A cleaned value, or the plain sentence saying what is wrong as a 422. */
const orRefuse = (c: Cleaned<string>): string => {
  if ("error" in c) throw new ValidationError(c.error);
  return c.value;
};

/**
 * A mobile number as 10 digits starting 6 to 9 (the rule itself lives in
 * @core studentFields.ts, so custom phone fields follow it too).
 */
export function cleanPhone(raw: string, label = LABEL.phone): string {
  return orRefuse(corePhone(raw, label));
}

export function cleanEmail(raw: string): string {
  return orRefuse(coreEmail(raw, LABEL.email));
}

export function cleanBloodGroup(raw: string): string {
  const text = raw.trim().toUpperCase().replace(/\s+/g, "").replace(/POSITIVE|POS/, "+").replace(/NEGATIVE|NEG/, "-");
  if (!(BLOOD_GROUPS as readonly string[]).includes(text)) {
    throw new ValidationError(`${LABEL.bloodGroup} must be one of ${BLOOD_GROUPS.join(", ")}`);
  }
  return text;
}

export function cleanAddress(raw: string): string {
  const text = raw.split(/\r?\n/).map((l) => l.trim().replace(/\s+/g, " ")).filter(Boolean).join("\n");
  if (text.length > 400) throw new ValidationError(`${LABEL.address} is too long (400 letters at most)`);
  return text;
}

/** A person's name: one line, spaces tidied, letters (any script), spaces and . ' - only. */
export function cleanPersonName(raw: string, label = LABEL.fatherName): string {
  const text = raw.trim().replace(/\s+/g, " ");
  if (text.length > 100) throw new ValidationError(`${label} is too long (100 letters at most)`);
  if (!/^[\p{L}\p{M}][\p{L}\p{M} .'-]*$/u.test(text)) throw new ValidationError(`${label} can have letters, spaces and . ' - only`);
  return text;
}

export const EARLIEST_BIRTH = "1940-01-01";
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** A date of birth as "YYYY-MM-DD": a real day, not in the future, not before 1940. Never goes through a local-time Date. */
export function cleanDateOfBirth(raw: string, today = localToday()): string {
  const iso = parseDate(raw);
  if (!iso) throw new ValidationError(`${LABEL.dateOfBirth} must be a date like 05/03/2006`);
  if (iso > today) throw new ValidationError(`${LABEL.dateOfBirth} cannot be in the future`);
  if (iso < EARLIEST_BIRTH) throw new ValidationError(`${LABEL.dateOfBirth} cannot be before 01/01/1940`);
  return iso;
}

/** The day as the database column holds it (midnight UTC, @db.Date), and back. A fixed zone, so the day never shifts. */
export const dayToColumn = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
export const dayFromColumn = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

type DetailColumns = { [K in Exclude<DetailKey, "dateOfBirth">]?: string | null } & { dateOfBirth?: Date | null };
/** Details as the Student row keeps them: the date of birth is a Date column, the rest text. */
export function toColumns(d: Partial<Details>): DetailColumns {
  const { dateOfBirth, ...rest } = d;
  return dateOfBirth === undefined ? rest : { ...rest, dateOfBirth: dateOfBirth === null ? null : dayToColumn(dateOfBirth) };
}
/** The reverse: a Student row's details as plain text, the date of birth as "YYYY-MM-DD". */
export function fromRow(r: DetailColumns): Details {
  return Object.fromEntries(DETAIL_KEYS.map((k) => [k, k === "dateOfBirth" ? dayFromColumn(r.dateOfBirth) : (r[k] ?? null)])) as Details;
}

const CLEAN: Record<DetailKey, (raw: string) => string> = {
  phone: (r) => cleanPhone(r, LABEL.phone),
  email: cleanEmail,
  fatherPhone: (r) => cleanPhone(r, LABEL.fatherPhone),
  motherPhone: (r) => cleanPhone(r, LABEL.motherPhone),
  bloodGroup: cleanBloodGroup,
  address: cleanAddress,
  fatherName: (r) => cleanPersonName(r),
  dateOfBirth: (r) => cleanDateOfBirth(r),
};

/**
 * Check what was sent. Only the details that were sent come back: a blank one
 * as null (clear it), a filled one tidied. A detail that was left out is absent,
 * so the caller can tell "leave it" from "clear it".
 */
export function cleanDetails(input: DetailsIn): Partial<Details> {
  const out: Partial<Details> = {};
  for (const key of DETAIL_KEYS) {
    if (!(key in input) || input[key] === undefined) continue;
    const raw = input[key];
    out[key] = raw === null || String(raw).trim() === "" ? null : CLEAN[key](String(raw));
  }
  return out;
}

/** Which of the details differ between what is kept and what was sent. Names only: the audit never holds the values. */
export function changedDetails(before: Details, after: Partial<Details>): DetailKey[] {
  return DETAIL_KEYS.filter((k) => k in after && (after[k] ?? null) !== (before[k] ?? null));
}

/** Does this text look like a phone number someone is searching for (digits only, at least 5)? */
export const looksLikePhone = (q: string) => /^[\d\s+-]{5,}$/.test(q) && q.replace(/\D/g, "").length >= 5;
