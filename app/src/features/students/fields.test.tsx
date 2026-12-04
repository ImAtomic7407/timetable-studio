import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { FieldKind } from "@core";
import type { StudentField } from "../../data/api/studentFields";
import {
  cellText, clubFields, draftsFor, formFields, headingChipText, headingChoices, inOrder, listFields, valuesToSend, waitingText,
} from "./fields";
import {
  blankOption, canGoOnCard, formFromRules, inputFromForm, newFieldForm, NO_RULES, previewField, rulesFromForm, seats, seenBy,
} from "./fieldSettings";
import { FieldControl } from "./FieldControl";
import { StudentSettings } from "./StudentSettings";

const field = (id: string, kind: FieldKind, over: Partial<StudentField> = {}): StudentField => ({
  id, builtIn: null, label: id, kind, rules: null, order: 0, showInList: false, inHeading: false, searchable: false,
  required: false, private: false, onCard: false, archived: false, version: 1, options: [], ...over,
});
const opt = (id: string, label: string, over = {}) => ({ id, label, order: 0, capacity: null, archived: false, ...over });

const aadhaar = field("aadhaar", "TEXT", { label: "Aadhaar", rules: { chars: "digits", groups: [4, 4, 4] }, order: 2, showInList: true, private: true });
const hostel = field("hostel", "CHOICE", { label: "Hostel", order: 1, showInList: true, inHeading: true, options: [opt("h1", "Block A"), opt("h2", "Block B"), opt("h3", "Old", { archived: true })] });
const clubs = field("clubs", "MEMBERSHIP", { label: "Clubs", order: 3, showInList: true, inHeading: true, options: [opt("c1", "Music"), opt("c2", "Chess")] });
const built = field("phone", "PHONE", { builtIn: "phone", showInList: true });
const gone = field("old", "TEXT", { archived: true, showInList: true });
const all = [aadhaar, hostel, clubs, built, gone];

describe("which fields go where", () => {
  it("keeps the staff order", () => {
    expect(inOrder([aadhaar, hostel]).map((f) => f.id)).toEqual(["hostel", "aadhaar"]);
  });
  it("asks the form for custom, active fields that are not clubs", () => {
    expect(formFields(all, true).map((f) => f.id)).toEqual(["hostel", "aadhaar"]);
  });
  it("hides private fields from those who may not see contact details", () => {
    expect(formFields(all, false).map((f) => f.id)).toEqual(["hostel"]);
    expect(listFields(all, false).map((f) => f.id)).toEqual(["hostel", "clubs"]);
    expect(listFields(all, true).map((f) => f.id)).toEqual(["hostel", "aadhaar", "clubs"]);
  });
  it("shows a built-in detail set to show in the list, but never Phone twice (it has its own column)", () => {
    const dob = field("dob", "DATE", { builtIn: "dateOfBirth", showInList: true, order: 4, private: true });
    expect(listFields([...all, dob], true).map((f) => f.id)).toEqual(["hostel", "aadhaar", "clubs", "dob"]);
    expect(listFields([...all, dob], false).map((f) => f.id)).toEqual(["hostel", "clubs"]);
  });
  it("adds the field a request points at, even when it is not set to show; private still needs contact rights", () => {
    const dob = field("dob", "DATE", { builtIn: "dateOfBirth", showInList: false, order: 4, private: true });
    const pet = field("pet", "TEXT", { showInList: false, order: 5 });
    expect(listFields([...all, dob, pet], true, "dob").map((f) => f.id)).toEqual(["hostel", "aadhaar", "clubs", "dob"]);
    expect(listFields([...all, dob, pet], false, "dob").map((f) => f.id)).toEqual(["hostel", "clubs"]);
    expect(listFields([...all, dob, pet], false, "pet").map((f) => f.id)).toEqual(["hostel", "clubs", "pet"]);
    expect(listFields(all, true, "phone").map((f) => f.id)).toEqual(["hostel", "aadhaar", "clubs"]);
  });
  it("lists clubs apart", () => {
    expect(clubFields(all, true).map((f) => f.id)).toEqual(["clubs"]);
  });
});

describe("filling in a student", () => {
  it("starts with blanks, and with what the student already has", () => {
    expect(draftsFor([hostel, aadhaar])).toEqual({ hostel: [], aadhaar: "" });
    expect(draftsFor([hostel, aadhaar], { fields: { hostel: ["h1"], aadhaar: "123456789012" } })).toEqual({ hostel: ["h1"], aadhaar: "1234 5678 9012" });
  });
  it("sends only what changed, cleaned the way it is stored", () => {
    const r = valuesToSend([aadhaar], { aadhaar: "1234 5678 9012" });
    expect(r).toEqual({ values: { aadhaar: "123456789012" } });
    expect(valuesToSend([aadhaar], { aadhaar: "1234 5678 9012" }, { fields: { aadhaar: "123456789012" } })).toEqual({ values: {} });
  });
  it("names the field that breaks a rule", () => {
    const r = valuesToSend([aadhaar], { aadhaar: "12ab" });
    expect("error" in r && r.error).toMatch(/Aadhaar/);
  });
  it("clears an answer that is emptied", () => {
    expect(valuesToSend([aadhaar], { aadhaar: "" }, { fields: { aadhaar: "123456789012" } })).toEqual({ values: { aadhaar: null } });
  });
  it("insists on a required field", () => {
    const need = { ...aadhaar, required: true };
    const r = valuesToSend([need], { aadhaar: "" }, { fields: { aadhaar: "123456789012" } });
    expect("error" in r && r.error).toMatch(/must be filled/);
  });
});

describe("what the list shows", () => {
  it("shows the answer as the field writes it", () => {
    expect(cellText(aadhaar, { fields: { aadhaar: "123456789012" }, memberships: [] })).toBe("1234 5678 9012");
    expect(cellText(hostel, { fields: { hostel: ["h2"] }, memberships: [] })).toBe("Block B");
    expect(cellText(aadhaar, { fields: {}, memberships: [] })).toBe("");
  });
  it("shows confirmed clubs, and keeps the waiting ones apart", () => {
    const memberships = [
      { id: "m1", fieldId: "clubs", optionId: "c1", state: "CONFIRMED" as const },
      { id: "m2", fieldId: "clubs", optionId: "c2", state: "REQUESTED" as const },
    ];
    expect(cellText(clubs, { fields: {}, memberships })).toBe("Music");
    expect(waitingText(clubs, { memberships })).toEqual(["Chess"]);
  });
});

describe("column heading lists", () => {
  it("offers a list only for kinds with a short list of answers", () => {
    expect(headingChoices(aadhaar)).toEqual([]);
    expect(headingChoices(hostel).map((c) => c.text)).toEqual(["Block A", "Block B"]);
    expect(headingChoices(field("ok", "YES_NO")).map((c) => c.value)).toEqual(["yes", "no"]);
    expect(headingChoices(clubs).map((c) => c.text)).toEqual(["Music", "Chess", "Waiting for confirmation"]);
  });
  it("words the chip", () => {
    expect(headingChipText(hostel, "h2")).toBe("Hostel: Block B");
    expect(headingChipText(clubs, "waiting")).toBe("Clubs: Waiting for confirmation");
  });
});

describe("the add-a-field form", () => {
  it("turns the boxes into rules, only what differs from the default", () => {
    expect(rulesFromForm("TEXT", NO_RULES)).toEqual({ rules: {} });
    expect(rulesFromForm("TEXT", { ...NO_RULES, chars: "digits", groups: "4, 4 4", groupWith: "dash" }))
      .toEqual({ rules: { chars: "digits", groups: [4, 4, 4], groupWith: "dash" } });
    expect(rulesFromForm("DATE", { ...NO_RULES, style: "D MMM YYYY", notFuture: true })).toEqual({ rules: { style: "D MMM YYYY", notFuture: true } });
    expect(rulesFromForm("MEMBERSHIP", { ...NO_RULES, needsConfirm: false })).toEqual({ rules: { needsConfirm: false } });
  });
  it("says what is wrong in plain words", () => {
    expect("error" in rulesFromForm("TEXT", { ...NO_RULES, groups: "4, x" })).toBe(true);
    expect("error" in rulesFromForm("NUMBER", { ...NO_RULES, lowest: "10", highest: "2" })).toBe(true);
  });
  it("reads saved rules back into the boxes", () => {
    const back = formFromRules({ chars: "digits", groups: [4, 4], style: "YYYY-MM-DD" });
    expect(back.groups).toBe("4, 4");
    expect(rulesFromForm("TEXT", back)).toEqual({ rules: { chars: "digits", groups: [4, 4] } });
  });
  it("needs a name, and answers for a choice", () => {
    const base = newFieldForm();
    expect(inputFromForm(base)).toEqual({ error: "Give the field a name" });
    const choice = { ...base, label: "Hostel", kind: "CHOICE" as const };
    expect("error" in inputFromForm(choice)).toBe(true);
    const ok = inputFromForm({ ...choice, options: [blankOption("A"), blankOption("B")] });
    expect("input" in ok && ok.input.options?.map((o) => o.label)).toEqual(["A", "B"]);
  });
  it("refuses two answers with the same name", () => {
    const r = inputFromForm({ ...newFieldForm(), label: "Hostel", kind: "CHOICE", options: [blankOption("A"), blankOption("a")] });
    expect("error" in r && r.error).toMatch(/twice/);
  });
  it("takes seats for clubs only, as whole numbers", () => {
    expect(seats("")).toBeNull();
    expect(seats("30")).toBe(30);
    expect(seats("0")).toBe("bad");
    expect(seats("2.5")).toBe("bad");
    const club = inputFromForm({ ...newFieldForm(), label: "Clubs", kind: "MEMBERSHIP", options: [{ ...blankOption("Music"), capacity: "25" }] });
    expect("input" in club && club.input.options).toEqual([{ label: "Music", capacity: 25 }]);
    const bad = inputFromForm({ ...newFieldForm(), label: "Clubs", kind: "MEMBERSHIP", options: [{ ...blankOption("Music"), capacity: "x" }] });
    expect("error" in bad).toBe(true);
  });
  it("drops list options a kind cannot use", () => {
    const r = inputFromForm({ ...newFieldForm(), label: "Notes", kind: "TEXT", inHeading: true, searchable: true });
    expect("input" in r && r.input.inHeading).toBe(false);
    expect("input" in r && r.input.searchable).toBe(true);
  });
  it("previews the field as it will be", () => {
    const p = previewField({ ...newFieldForm(), label: "Aadhaar", rules: { ...NO_RULES, chars: "digits" } });
    expect(p?.label).toBe("Aadhaar");
    expect(p?.rules).toEqual({ chars: "digits" });
    expect(seenBy({ private: true })).toBe("Contact details only");
  });
});

describe("what is drawn", () => {
  const html = (f: StudentField, value: string | string[] = "") => renderToStaticMarkup(<FieldControl field={f} value={value} onChange={() => {}} />);
  it("draws a text box with its name and rule", () => {
    const out = html(aadhaar);
    expect(out).toContain("Aadhaar");
    expect(out).toContain("<input");
  });
  it("draws a choice as a list of answers, hiding the stopped ones unless held", () => {
    const out = html(hostel, ["h1"]);
    expect(out).toContain("Block A");
    expect(out).toContain("Block B");
    expect(out).not.toContain("Old");
    expect(html(hostel, ["h3"])).toContain("Old");
  });
  it("marks a required field", () => {
    expect(html({ ...aadhaar, required: true })).toContain("must be filled in");
  });
  it("shows the settings page while it loads", () => {
    const out = renderToStaticMarkup(<StudentSettings onBack={() => {}} toast={() => {}} />);
    expect(out).toContain("Student settings");
    expect(out).toContain("Add a field");
    expect(out).toContain("Loading");
  });
});

describe("fields on the student's card", () => {
  it("never lets the date of birth go on the card", () => {
    expect(canGoOnCard({ builtIn: "dateOfBirth" })).toBe(false);
    expect(canGoOnCard({ builtIn: "phone" })).toBe(true);
    expect(canGoOnCard({ builtIn: null })).toBe(true);
  });
  it("starts off, and sends the choice with a new field", () => {
    expect(newFieldForm().onCard).toBe(false);
    const r = inputFromForm({ ...newFieldForm(), label: "Hostel", onCard: true });
    expect("input" in r && r.input.onCard).toBe(true);
  });
});
