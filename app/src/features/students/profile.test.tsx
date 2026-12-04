import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { FieldKind } from "@core";
import type { StudentField } from "../../data/api/studentFields";
import type { Student, StudentProfile } from "../../data/api/students";
import { spanText } from "../records/records";
import type { LibraryCard } from "../library/library";
import { attendanceLines, clubRows, detailRows, placementLine, type StudentAttendance } from "./profile";
import { ProfileView } from "./StudentProfile";

const field = (id: string, kind: FieldKind, over: Partial<StudentField> = {}): StudentField => ({
  id, builtIn: null, label: id, kind, rules: null, order: 0, showInList: false, inHeading: false, searchable: false,
  required: false, private: false, onCard: false, archived: false, version: 1, options: [], ...over,
});
const opt = (id: string, label: string) => ({ id, label, order: 0, capacity: null, archived: false });
const hostel = field("hostel", "CHOICE", { label: "Hostel", order: 1, options: [opt("h1", "Block A")] });
const aadhaar = field("aadhaar", "TEXT", { label: "Aadhaar", order: 2, private: true });
const clubs = field("clubs", "MEMBERSHIP", { label: "Clubs", order: 3, options: [opt("c1", "Music"), opt("c2", "Chess")] });
// Built-in details come from the same field list; the server fills `fields[id]` for them.
const phone = field("f-phone", "PHONE", { builtIn: "phone", label: "Phone", order: 4, private: true });
const dob = field("f-dob", "DATE", { builtIn: "dateOfBirth", label: "Date of birth", order: 5, private: true, rules: { style: "DD/MM/YYYY" } });
const address = field("f-address", "TEXT", { builtIn: "address", label: "Address", order: 6, private: true, rules: { lines: "several" } });
const fields = [hostel, aadhaar, clubs, phone, dob, address];

const student = (over: Partial<Student> = {}): Student => ({
  id: "s1", rollNo: "26BCA235", admissionYear: 2026, serial: 235, name: "Asha Kumari", status: "ACTIVE", statusOn: null, statusReason: null,
  sectionId: "sec", streamCode: "BCA", stream: "BCA", year: 1, section: "A", classId: "c", className: "BCA 1 A", retired: false,
  account: null,
  details: { phone: "9876543210", email: "", fatherPhone: null, motherPhone: null, bloodGroup: "O+", address: "Mill Lane\nRivertown", fatherName: "Ramesh Kumar", dateOfBirth: "2008-03-05" },
  fields: { hostel: ["h1"], aadhaar: "123412341234", "f-phone": "9876543210", "f-dob": "2008-03-05", "f-address": "Mill Lane\nRivertown" },
  memberships: [{ id: "m1", fieldId: "clubs", optionId: "c1", state: "CONFIRMED" }, { id: "m2", fieldId: "clubs", optionId: "c2", state: "REQUESTED" }],
  ...over,
});
const profile = (over: Partial<StudentProfile> = {}): StudentProfile => ({
  student: student(),
  hasPhoto: true,
  placements: [
    { className: "BCA 1 A", fromDay: "2026-08-01", toDay: null, endReason: null },
    { className: "BCA 1 B", fromDay: "2026-07-01", toDay: "2026-07-31", endReason: "MOVED" },
  ],
  ...over,
});
const attendance: StudentAttendance = {
  from: "2026-04-01", to: "2026-10-15", attended: 7, held: 10,
  bySubject: [{ subject: "C programming", attended: 5, held: 6 }, { subject: "Maths", attended: 2, held: 4 }],
  weeks: [{ from: "2026-10-12", to: "2026-10-18", present: 2, total: 4 }, { from: "2026-09-28", to: "2026-10-04", present: 5, total: 6 }],
  months: [{ from: "2026-10-01", to: "2026-10-31", present: 7, total: 10 }],
};
const view = (p: StudentProfile, over: { canContacts?: boolean; withAttendance?: boolean; photo?: string | null } = {}) =>
  renderToStaticMarkup(
    <ProfileView p={p} photo={over.photo ?? null} fields={fields} canContacts={over.canContacts ?? true}
                 attendance={over.withAttendance === false ? null : { data: attendance, error: null }} view="week" onView={() => {}} />,
  );

describe("a student's profile, in words", () => {
  it("names weeks and months", () => {
    expect(spanText({ from: "2026-10-12", to: "2026-10-18" }, "week")).toBe("12 – 18 Oct");
    expect(spanText({ from: "2026-09-28", to: "2026-10-04" }, "week")).toBe("28 Sep – 4 Oct");
    expect(spanText({ from: "2026-10-01", to: "2026-10-31" }, "month")).toBe("October 2026");
  });
  it("lists every field filled in, built-in and added, in the settings order", () => {
    const rows = detailRows(fields, student(), true);
    // Clubs have a part of their own now (clubRows), so they are not repeated here.
    expect(rows.map((r) => r.label)).toEqual(["Hostel", "Aadhaar", "Phone", "Date of birth", "Address"]);
    expect(rows.find((r) => r.id === "f-phone")?.text).toBe("98765 43210");
    expect(rows.find((r) => r.id === "f-dob")?.text).toBe("05/03/2008");
    expect(rows.find((r) => r.id === "f-address")?.several).toBe(true);
  });
  it("lists each club they are in, and the ones they asked for and wait on", () => {
    expect(clubRows(fields, student(), true)).toEqual([
      { id: "clubs", label: "Clubs", clubs: [{ name: "Music", waiting: false }, { name: "Chess", waiting: true }] },
    ]);
    expect(clubRows(fields, student({ memberships: [] }), true)).toEqual([]);
  });
  it("keeps a private club list from a reader without contacts", () => {
    const secret = field("secret", "MEMBERSHIP", { label: "Support group", private: true, options: [opt("x1", "Peer help")] });
    const s = student({ memberships: [{ id: "m9", fieldId: "secret", optionId: "x1", state: "CONFIRMED" }] });
    expect(clubRows([secret], s, true)).toHaveLength(1);
    expect(clubRows([secret], s, false)).toEqual([]);
  });
  it("leaves out empty, archived and private fields for a reader without contacts", () => {
    const old = field("old", "TEXT", { label: "Old", archived: true });
    const s = student({ fields: { old: "x", aadhaar: "1", "f-dob": "2008-03-05" } });
    expect(detailRows([...fields, old], s, true).map((r) => r.label)).toEqual(["Aadhaar", "Date of birth"]);
    expect(detailRows([...fields, old], s, false).map((r) => r.label)).toEqual([]);
  });
  it("says when a class began and how it ended", () => {
    expect(placementLine(profile().placements[0])).toEqual({ className: "BCA 1 A", when: "1 Aug 2026 – now", ended: "" });
    expect(placementLine(profile().placements[1]).ended).toBe("Moved to another class");
  });
  it("counts each week, month or subject and marks those under 75%", () => {
    const weeks = attendanceLines(attendance, "week");
    expect(weeks.map((l) => [l.label, l.percent, l.short])).toEqual([["12 – 18 Oct", 50, true], ["28 Sep – 4 Oct", 83, false]]);
    expect(attendanceLines(attendance, "month")[0]).toMatchObject({ label: "October 2026", percent: 70, short: true });
    expect(attendanceLines(attendance, "subject").map((l) => l.label)).toEqual(["C programming", "Maths"]);
  });
});

describe("the profile on screen", () => {
  it("shows photo, contacts, private answers, clubs, history and attendance to the office", () => {
    const html = view(profile(), { photo: "blob:x" });
    expect(html).toContain('src="blob:x"');
    expect(html).toContain("98765 43210");
    expect(html).toContain("Date of birth");
    expect(html).toContain("05/03/2008");
    expect(html).toContain("Aadhaar");
    expect(html).toContain("Block A");
    expect(html).toContain("Music");
    expect(html).toContain("Waiting: Chess");
    expect(html).toContain("1 Aug 2026 – now");
    expect(html).toContain("12 – 18 Oct");
    expect(html).toContain('class="is-short"');
  });
  it("refuses contacts, photo and private fields to a reader without the contacts permission", () => {
    // The server sends no details and no photo answer; the screen must not invent them either.
    const html = view(profile({ hasPhoto: null, student: student({ details: null, fields: { hostel: ["h1"] } }) }), { canContacts: false });
    expect(html).not.toContain("stu-photo-box");
    expect(html).not.toContain("Aadhaar");
    expect(html).not.toContain("Date of birth");
    expect(html).not.toContain("98765");
    expect(html).toContain("Block A");
  });
  it("shows no attendance to a reader without attendance records", () => {
    const html = view(profile(), { withAttendance: false });
    expect(html).not.toContain("Attendance");
    expect(html).not.toContain("12 – 18 Oct");
  });
  it("says so when nothing was held", () => {
    const none = { ...attendance, attended: 0, held: 0, bySubject: [], weeks: [], months: [] };
    const html = renderToStaticMarkup(
      <ProfileView p={profile()} photo={null} fields={fields} canContacts attendance={{ data: none, error: null }} view="week" onView={() => {}} />,
    );
    expect(html).toContain("No class registers for them yet.");
  });
});

const card: LibraryCard = {
  months: [{ month: "2026-12", carried: 0, given: 600, owed: 600, done: 120, left: 480 }],
  pace: { daysLeft: 20, perDay: 24 },
  grants: [{ id: "g1", month: "2026-12", minutes: 600, reason: null, by: "Librarian", at: "2026-12-01T09:00:00Z" }],
  days: [],
};
const lib = (over: { canGive?: boolean; canFix?: boolean } = {}) =>
  ({ card, error: false, canGive: over.canGive ?? true, canFix: over.canFix ?? true, onGive: () => {}, onFix: () => {} });
const page = (p: StudentProfile, over: { library?: ReturnType<typeof lib> | null; withAttendance?: boolean; actions?: boolean } = {}) =>
  renderToStaticMarkup(
    <ProfileView p={p} photo={null} fields={fields} canContacts today="2026-12-04"
                 attendance={over.withAttendance === false ? null : { data: attendance, error: null }} view="week" onView={() => {}}
                 library={over.library === undefined ? lib() : over.library} active="attendance" onJump={() => {}}
                 actions={over.actions === false ? undefined : { onEdit: () => {}, onStatus: () => {}, onGiveHours: () => {} }} />,
  );
const between = (html: string, from: string, to: string) => html.slice(html.indexOf(from), html.indexOf(to, html.indexOf(from)));

describe("the profile as one page", () => {
  it("heads the page with the name, roll no., class, status and the actions", () => {
    const html = page(profile());
    expect(html).toMatch(/<h1[^>]*>Asha Kumari<\/h1>/);
    expect(html).toContain("26BCA235");
    expect(html).toContain("BCA 1 A");
    const actions = between(html, 'class="spp-actions"', "</div>");
    expect(actions).toContain(">Edit<");
    expect(actions).toContain("Change status…");
    expect(actions).toContain("Add library hours");
  });
  it("offers to bring back a student who has left", () => {
    const html = page(profile({ student: student({ status: "LEFT", statusOn: "2026-11-01" }) }));
    expect(between(html, 'class="spp-actions"', "</div>")).toContain("Bring back…");
  });
  it("has no actions for a reader who may only look", () => {
    expect(page(profile(), { actions: false })).not.toContain('class="spp-actions"');
  });
  it("has a bar with a button for each part, the part in view marked", () => {
    const html = page(profile());
    const nav = between(html, "<nav", "</nav>");
    expect(nav).toContain('aria-label="Parts of this page"');
    for (const label of ["Overview", "Attendance", "Library", "Details", "Clubs", "Classes"]) expect(nav).toContain(`>${label}<`);
    expect(nav).toMatch(/aria-current="true"[^>]*>Attendance</);
    for (const id of ["overview", "attendance", "library", "details", "clubs", "classes"]) expect(html).toContain(`id="spp-${id}"`);
  });
  it("sums them up at the top: attendance, library hours left, clubs, joined", () => {
    const glance = between(page(profile()), 'class="spp-glance"', "</ul>");
    expect(glance).toContain("70%");
    expect(glance).toContain("8 h");
    expect(glance).toContain("Clubs");
    expect(glance).toContain("2026");
  });
  it("shows clubs in their own part, waiting ones marked", () => {
    const clubsPart = between(page(profile()), 'id="spp-clubs"', "</section>");
    expect(clubsPart).toContain("Music");
    expect(clubsPart).toContain("Waiting: Chess");
  });
  it("refuses Add library hours to the desk without library.hours", () => {
    const html = page(profile(), { library: lib({ canGive: false, canFix: true }) });
    expect(html).toContain('id="spp-library"');
    expect(html).not.toContain("Add library hours");
  });
  it("shows no library part, tile or button to a reader without the library permissions", () => {
    const html = page(profile(), { library: null });
    expect(html).not.toContain("spp-library");
    expect(html).not.toContain("Library");
    expect(html).not.toContain("Add library hours");
  });
  it("shows no attendance part, tile or button without attendance.records", () => {
    const html = page(profile(), { withAttendance: false });
    expect(html).not.toContain("spp-attendance");
    expect(html).not.toContain("70%");
  });
  it("gives no colour through a style attribute (colours come from the theme)", () => {
    const html = page(profile());
    expect(html).not.toMatch(/style="[^"]*(colou?r|background|border|fill|#)/i);
  });
});
