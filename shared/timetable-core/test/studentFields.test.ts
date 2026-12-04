import { describe, expect, it } from "vitest";
import {
  checkRules, cleanEmail, cleanPhone, cleanValue, describeRules, fitsRules, formatValue, parseDate,
  type FieldDef, type FieldKind, type FieldRules,
} from "../src";

const f = (kind: FieldKind, rules: FieldRules = {}, extra: Partial<FieldDef> = {}): FieldDef => ({ label: "It", kind, rules, ...extra });
const value = (field: FieldDef, raw: unknown, today?: string) => {
  const c = cleanValue(field, raw, { today });
  if ("error" in c) throw new Error(c.error);
  return c.value;
};
const error = (field: FieldDef, raw: unknown, today?: string) => {
  const c = cleanValue(field, raw, { today });
  return "error" in c ? c.error : null;
};

describe("student fields: text", () => {
  const aadhaar = f("TEXT", { chars: "digits", groups: [4, 4, 4], groupWith: "space" });
  it("stores grouped text bare and shows it in its groups", () => {
    expect(value(aadhaar, "1234 5678-9012")).toBe("123456789012");
    expect(formatValue(aadhaar, "123456789012")).toBe("1234 5678 9012");
    expect(formatValue({ ...aadhaar, rules: { ...aadhaar.rules, groupWith: "dash" } }, "123456789012")).toBe("1234-5678-9012");
  });
  it("says plainly what is wrong", () => {
    expect(error(aadhaar, "1234 5678")).toBe("It must be 12 characters, like 1234 5678 9012");
    expect(error(aadhaar, "1234 5678 901A")).toBe("It may hold digits only");
    expect(error(f("TEXT", { chars: "letters" }), "Asha 2")).toBe("It may hold letters only");
    expect(error(f("TEXT", { maxLength: 3 }), "abcd")).toBe("It is too long (3 characters at most)");
  });
  it("keeps capitals, one line or several, and blank means clear", () => {
    expect(value(f("TEXT", { chars: "both", capitals: true }), " br01 ab1234 ")).toBe("BR01 AB1234");
    expect(value(f("TEXT"), "  a \n  b  ")).toBe("a b");
    expect(value(f("TEXT", { lines: "several" }), "  a  x \n\n  b  ")).toBe("a x\nb");
    expect(value(f("TEXT"), "   ")).toBeNull();
    expect(value(f("TEXT"), null)).toBeNull();
  });
});

describe("student fields: numbers, dates, yes/no", () => {
  it("numbers: whole or with places, within the range", () => {
    expect(value(f("NUMBER"), "1,200")).toBe(1200);
    expect(error(f("NUMBER"), "12.5")).toBe("It must be a whole number");
    expect(value(f("NUMBER", { places: 2 }), "12.50")).toBe(12.5);
    expect(formatValue(f("NUMBER", { places: 2 }), 12.5)).toBe("12.50");
    expect(error(f("NUMBER", { places: 1 }), "1.25")).toBe("It can have at most 1 decimal places");
    expect(error(f("NUMBER", { lowest: 0, highest: 100 }), "101")).toBe("It must be at most 100");
    expect(error(f("NUMBER"), "ten")).toBe("It must be a number");
  });
  it("dates: day first, stored ISO, shown in the chosen style", () => {
    const dob = f("DATE", { style: "D MMM YYYY", notFuture: true, notBefore: "1990-01-01" });
    expect(value(dob, "05/03/2007", "2026-10-07")).toBe("2007-03-05");
    expect(value(dob, "5 Mar 2007", "2026-10-07")).toBe("2007-03-05");
    expect(value(dob, "2007-03-05", "2026-10-07")).toBe("2007-03-05");
    expect(formatValue(dob, "2007-03-05")).toBe("5 Mar 2007");
    expect(formatValue(f("DATE", { style: "DD-MM-YYYY" }), "2007-03-05")).toBe("05-03-2007");
    expect(error(dob, "31/02/2007", "2026-10-07")).toBe("It must be a date like 5 Mar 2027");
    expect(error(dob, "01/01/2027", "2026-10-07")).toBe("It cannot be in the future");
    expect(error(dob, "01/01/1980", "2026-10-07")).toBe("It cannot be before 1 Jan 1990");
    expect(parseDate("12/31/2007")).toBeNull();
  });
  it("yes or no", () => {
    expect(value(f("YES_NO"), "Yes")).toBe(true);
    expect(value(f("YES_NO"), false)).toBe(false);
    expect(formatValue(f("YES_NO"), false)).toBe("No");
    expect(error(f("YES_NO"), "maybe")).toBe("It must be yes or no");
  });
});

describe("student fields: choices, phone, email, clubs", () => {
  const options = [{ id: "o1", label: "Hindi" }, { id: "o2", label: "Bengali" }, { id: "o3", label: "Urdu", archived: true }];
  const lang = f("CHOICE", { several: false }, { options });
  it("stores option ids, takes an option's words too, and shows the labels", () => {
    expect(value(lang, "o1")).toEqual(["o1"]);
    expect(value(lang, "bengali")).toEqual(["o2"]);
    expect(error(lang, ["o1", "o2"])).toBe("It takes one answer");
    expect(value({ ...lang, rules: { several: true } }, ["o1", "o2", "o1"])).toEqual(["o1", "o2"]);
    expect(error(lang, "o9")).toBe('"o9" is not one of the answers for It');
    expect(formatValue(lang, ["o3"])).toBe("Urdu (no longer offered)");
  });
  it("an option no longer offered may be kept, never newly given", () => {
    expect(error(lang, "o3")).toBe('"Urdu" is no longer offered for It');
    expect(cleanValue(lang, ["o3"], { held: ["o3"] })).toEqual({ value: ["o3"] });
  });
  it("phone and email follow the one rule the built-in details use", () => {
    expect(cleanPhone("+91 98765 43210")).toEqual({ value: "9876543210" });
    expect(cleanPhone("9123456789")).toEqual({ value: "9123456789" });
    expect(cleanPhone("12345")).toEqual({ error: "The phone number must be a 10-digit mobile number, like 98765 43210 (this one has 5 digits)" });
    // Ten digits, but no Indian mobile starts with 0 to 5: say so, not "use 10 digits".
    expect(cleanPhone("1234245634", "The student's phone number")).toEqual({ error: "The student's phone number must start with 6, 7, 8 or 9, as every Indian mobile number does" });
    expect(cleanEmail(" A@B.COM ")).toEqual({ value: "a@b.com" });
    expect(value(f("PHONE"), "098765-43210")).toBe("9876543210");
    expect(formatValue(f("PHONE"), "9876543210")).toBe("98765 43210");
    expect(error(f("EMAIL"), "nope")).toBe("It does not look right. It should be like name@example.com");
  });
  it("a club is never typed in", () => {
    expect(error(f("MEMBERSHIP"), "o1")).toMatch(/confirmed on its own/);
  });
  it("tells whether an old value still fits a tighter rule", () => {
    expect(fitsRules(f("TEXT", { maxLength: 3 }), "abcd")).toBe(false);
    expect(fitsRules(f("TEXT", { maxLength: 5 }), "abcd")).toBe(true);
    expect(fitsRules(f("NUMBER", { highest: 10 }), 12)).toBe(false);
    expect(fitsRules(f("DATE", { notFuture: true }), "2099-01-01")).toBe(true);
    expect(fitsRules(lang, ["o3"])).toBe(true);
  });
});

describe("student fields: the rules themselves", () => {
  it("fills defaults and refuses rules of another kind", () => {
    expect(checkRules("TEXT", {})).toEqual({ value: { chars: "any", lines: "one" } });
    expect(checkRules("MEMBERSHIP", undefined)).toEqual({ value: { several: false, needsConfirm: true } });
    expect(checkRules("DATE", { style: "D MMM YYYY", notBefore: "01/06/2020" })).toEqual({ value: { style: "D MMM YYYY", notBefore: "2020-06-01" } });
    expect(checkRules("NUMBER", { places: 5 })).toEqual({ error: "Decimal places must be from 0 to 4" });
    expect(checkRules("NUMBER", { lowest: 5, highest: 1 })).toEqual({ error: "The lowest number is above the highest" });
    expect(checkRules("YES_NO", { places: 2 })).toEqual({ error: '"places" is not a rule for a Yes / no field' });
    expect(checkRules("TEXT", { groups: [4, 0] })).toHaveProperty("error");
    expect(checkRules("TEXT", { groups: [4, 4], maxLength: 6 })).toHaveProperty("error");
    expect(checkRules("DATE", { style: "MM/DD/YYYY" })).toHaveProperty("error");
    expect(checkRules("TEXT", "x")).toHaveProperty("error");
  });
  it("describes the rules in plain words", () => {
    expect(describeRules(f("TEXT", { chars: "digits", groups: [4, 4, 4] }))).toBe("Digits only. 12 characters, shown as 1234 5678 9012.");
    expect(describeRules(f("NUMBER", { lowest: 0, highest: 100 }))).toBe("A whole number from 0 to 100.");
    expect(describeRules(f("DATE", { notFuture: true }))).toBe("A date like 05/03/2027. Not in the future.");
    expect(describeRules(f("MEMBERSHIP", { several: false, needsConfirm: true }))).toBe("One at a time. Staff confirm each request.");
  });
});
