import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  SHOW_MS, byDay, countText, csvName, dayLabel, editNote, filterLists, initials, presentCsv, scanCard, scanLine, sheetsQuery, split, visible, withMark,
  type Meeting, type ScanResult, type Sheet,
} from "./classAttendance";
import { MeetingRow, RegisterLists, RegisterRow } from "./TeacherAttendance";
import { CameraSwitch } from "../auth/CameraSwitch";

const student = (n: number, name: string, present: boolean, phone: string | null = `98765000${n}0`) =>
  ({ studentId: `s${n}`, rollNo: `26BCA00${n}`, name, phone, hasPhoto: false, present, how: present ? ("scan" as const) : null, markedAt: null });
const sheet = (over: Partial<Sheet> = {}): Sheet => {
  const students = [student(1, "Asha Kumari", true), student(2, "Bina Das", false), student(3, 'Chand "CJ" Oraon, Jr', true, null)];
  return {
    id: "sh1", date: "2026-10-09", period: 3, classId: "bca1a", className: "BCA 1st sem · A", subjectName: "Programming in C",
    teacherName: "Ms. Sara", startsAt: "11:40", endsAt: "12:30", streamCode: "BCA", canScan: false,
    editableUntil: "2026-10-11T12:30:00", canEdit: true, students, present: 2, total: 3, ...over,
  };
};
const meeting = (over: Partial<Meeting> = {}): Meeting => ({
  date: "2026-10-09", period: 3, classId: "bca1a", className: "BCA 1st sem · A", subjectName: "Programming in C",
  startsAt: "11:40", endsAt: "12:30", roomName: "Room 101", cover: false, sheet: null, canOpen: true, ...over,
});

describe("exporting who was present", () => {
  it("lists only present students as Name, Roll no., Phone", () => {
    expect(presentCsv(sheet())).toBe('Name,Roll no.,Phone\r\nAsha Kumari,26BCA001,9876500010\r\n"Chand ""CJ"" Oraon, Jr",26BCA003,\r\n');
  });
  it("defuses a name a spreadsheet would run as a formula", () => {
    const s = sheet({ students: [student(1, "=HYPERLINK(1)", true)] });
    expect(presentCsv(s).split("\r\n")[1]).toBe("'=HYPERLINK(1),26BCA001,9876500010");
  });
  it("names the file after the class, day and period", () => {
    expect(csvName(sheet())).toBe("BCA-1st-sem-A_2026-10-09_P3_present.csv");
  });
});

describe("the sheet", () => {
  it("recounts after a tap", () => {
    const s = withMark(sheet(), "s2", true);
    expect([s.present, s.students[1].how]).toEqual([3, "by_hand"]);
    expect(countText(withMark(s, "s1", false))).toBe("2 of 3 present");
    expect(withMark(sheet(), "s2", true, "scan").students[1].how).toBe("scan");
  });
  it("filters by present or absent and finds by name or roll no.", () => {
    const list = sheet().students;
    expect(visible(list, "", "absent").map((s) => s.name)).toEqual(["Bina Das"]);
    expect(visible(list, "bca003", "all").map((s) => s.studentId)).toEqual(["s3"]);
    expect(visible(list, " asha ", "present").map((s) => s.studentId)).toEqual(["s1"]);
  });
  it("says what a scan did in plain words", () => {
    const who = { studentId: "s1", rollNo: "26BCA001", name: "Asha Kumari", fatherName: null, hasPhoto: false, className: "BCA 1 B" };
    expect(scanLine({ result: "marked", student: who, present: 1, total: 3 })).toMatchObject({ tone: "ok", title: "Asha Kumari", body: "26BCA001 · present" });
    expect(scanLine({ result: "already", student: who, present: 1, total: 3 }).tone).toBe("same");
    expect(scanLine({ result: "not_in_class", student: who, present: 1, total: 3 }).body).toBe("Not in this class: BCA 1 B");
    expect(scanLine({ result: "not_a_code", student: null, present: 1, total: 3 }).title).toBe("Not a student code");
    expect(scanLine({ result: "not_in_class", student: null, present: 1, total: 3 })).toMatchObject({ tone: "bad", title: "Not in this class", body: "This student is not on this class list" });
    expect(scanLine({ result: "old", student: who, present: 1, total: 3 }).title).toBe("Card replaced");
    expect(scanLine({ result: "unsigned", student: who, present: 1, total: 3 }).body).toContain("needs a new card from the office");
    expect(scanLine({ result: "forged", student: null, present: 1, total: 3 })).toMatchObject({ tone: "bad", title: "Card not accepted" });
    expect(scanLine({ result: "old", student: null, present: 1, total: 3 }).body).toContain("This student");
  });
  it("lists who was present, then who was absent", () => {
    const { present, absent } = split(sheet().students, "");
    expect(present.map((s) => s.studentId)).toEqual(["s1", "s3"]);
    expect(absent.map((s) => s.studentId)).toEqual(["s2"]);
    expect(split(sheet().students, "bina").present).toEqual([]);
    const html = renderToStaticMarkup(<RegisterLists sheet={sheet()} q="" busy={new Set()} onToggle={() => {}} />);
    expect(html.indexOf("Asha Kumari")).toBeLessThan(html.indexOf("Bina Das"));
    expect(html.indexOf(">Present<")).toBeLessThan(html.indexOf(">Absent<"));
    expect(html).not.toContain("disabled");
  });
  it("shows each student's own phone as a call link, and none when there is no number", () => {
    const withNone = { ...sheet(), students: [student(1, "Asha Kumari", true), student(2, "Bina Das", false, null)] };
    const html = renderToStaticMarkup(<RegisterLists sheet={withNone} q="" busy={new Set()} onToggle={() => {}} />);
    expect(html).toContain('href="tel:987650001' + '0"');
    expect(html.match(/href="tel:/g)).toHaveLength(1);
  });
  it("locks the marks 48 hours after the class", () => {
    const closed = sheet({ canEdit: false, editableUntil: "2026-10-11T12:30:00" });
    const html = renderToStaticMarkup(<RegisterLists sheet={closed} q="" busy={new Set()} onToggle={() => {}} />);
    expect(html.match(/disabled=""/g)).toHaveLength(3);
    expect(editNote(closed)).toBe("This register was closed for changes on Sun 11 Oct, 12:30, 48 hours after the class.");
    expect(editNote(sheet())).toBe("You can change marks until Sun 11 Oct, 12:30, 48 hours after the class.");
  });
  it("a register closed because the teacher is away says so, not the 48 hours", () => {
    const away = sheet({ canEdit: false, away: "on_leave" });
    expect(editNote(away)).toBe("You are on leave this day, so this class's attendance is closed to you.");
    const html = renderToStaticMarkup(<RegisterLists sheet={away} q="" busy={new Set()} onToggle={() => {}} />);
    expect(html.match(/disabled=""/g)).toHaveLength(3);
  });
});

describe("the strip after a scan", () => {
  const who = { studentId: "s1", rollNo: "26BCA001", name: "Asha Kumari", fatherName: "Ramesh Kumar", phone: "9876500001", hasPhoto: true, className: "BCA 1 A" };
  const r = (over: Partial<ScanResult>): ScanResult => ({ result: "marked", student: who, present: 1, total: 3, ...over });
  it("shows the student's photo, full name and father's name", () => {
    expect(scanCard(r({}))).toEqual({ tone: "ok", title: "Asha Kumari", father: "Father: Ramesh Kumar", phone: "Phone: 9876500001", body: "26BCA001 · marked present", photoOf: "s1", person: true });
    expect(scanCard(r({ result: "already" }))).toMatchObject({ tone: "same", body: "26BCA001 · already present", photoOf: "s1" });
  });
  it("shows initials when the office has no photo, and leaves out a missing father's name", () => {
    const card = scanCard(r({ student: { ...who, hasPhoto: false, fatherName: null } }));
    expect([card.photoOf, card.father, card.person]).toEqual([null, null, true]);
    expect(initials("Asha  Kumari Devi")).toBe("AD");
    expect(initials("Asha")).toBe("A");
  });
  it("shows no photo or family name for a student of another class or a bad card", () => {
    for (const result of ["not_in_class", "old", "unsigned", "forged", "unknown", "not_a_code"] as const) {
      const card = scanCard(r({ result, student: { ...who, fatherName: "Ramesh Kumar" } }));
      expect([card.tone, card.person, card.photoOf, card.father, card.phone]).toEqual(["bad", false, null, null, null]);
    }
  });
});

describe("the list of classes", () => {
  it("names days plainly", () => {
    expect(dayLabel("2026-10-09", "2026-10-09")).toBe("Today");
    expect(dayLabel("2026-10-08", "2026-10-09")).toBe("Yesterday");
    expect(dayLabel("2026-10-05", "2026-10-09")).toBe("Mon 5 Oct");
  });
  it("groups the classes open for marking by day", () => {
    const later = meeting({ period: 5, canOpen: false });
    const list = [meeting(), later, meeting({ date: "2026-10-08", canOpen: true }), meeting({ date: "2026-09-20", canOpen: false })];
    expect(byDay(list.filter((m) => m.canOpen)).map(([d, ms]) => [d, ms.length])).toEqual([["2026-10-09", 1], ["2026-10-08", 1]]);
  });
  it("narrows past registers by stream and class", () => {
    const classes = [
      { classId: "bca1a", className: "BCA 1 A", streamCode: "BCA" },
      { classId: "mca1a", className: "MCA 1 A", streamCode: "MCA" },
      { classId: "bca3b", className: "BCA 3 B", streamCode: "BCA" },
    ];
    expect(filterLists(classes, "").streams).toEqual(["BCA", "MCA"]);
    expect(filterLists(classes, "BCA").classes.map((c) => c.classId)).toEqual(["bca1a", "bca3b"]);
    expect(sheetsQuery({})).toBe("");
    expect(sheetsQuery({ stream: "BCA", classId: "", before: "abc" })).toBe("?stream=BCA&before=abc");
  });
  it("shows a closed register with a lock instead of an arrow", () => {
    const row = { id: "r1", date: "2026-10-01", period: 2, classId: "bca1a", className: "BCA 1 A", subjectName: "Maths",
      streamCode: "BCA", startsAt: "09:55", endsAt: "10:45", canEdit: false, present: 30, total: 41 };
    const html = renderToStaticMarkup(<RegisterRow r={row} onOpen={() => {}} />);
    expect(html).toContain("30<span>/41</span>");
    expect(html).toContain("· closed");
    expect(html).toContain("<rect");
  });
  it("shows a taken class's count, and a closed one without a way in", () => {
    const taken = renderToStaticMarkup(<MeetingRow m={meeting({ sheet: { id: "x", present: 23, total: 40 } })} onOpen={() => {}} />);
    expect(taken).toContain("23<span>/40</span>");
    expect(taken).not.toContain("disabled");
    const closed = renderToStaticMarkup(<MeetingRow m={meeting({ canOpen: false, date: "2026-09-20" })} onOpen={() => {}} />);
    expect(closed).toContain("Not taken · closed");
    expect(closed).toContain("disabled");
    const cover = renderToStaticMarkup(<MeetingRow m={meeting({ cover: true })} onOpen={() => {}} />);
    expect(cover).toContain("· cover");
  });
});

describe("scanning one student after another", () => {
  it("keeps each scan on screen for two seconds", () => {
    expect(SHOW_MS).toBe(2000);
  });
  it("puts the camera switch on the camera picture, only when there is a second camera", () => {
    const on = renderToStaticMarkup(<CameraSwitch over status="active" canSwitch switching={false} onSwitch={() => {}} />);
    expect(on).toContain('class="cam-switch-over"');
    expect(on).toContain('aria-label="Switch camera"');
    expect(renderToStaticMarkup(<CameraSwitch over status="active" canSwitch={false} switching={false} onSwitch={() => {}} />)).toBe("");
    expect(renderToStaticMarkup(<CameraSwitch status="active" canSwitch switching={false} onSwitch={() => {}} />)).not.toContain("cam-switch-over");
  });
});
