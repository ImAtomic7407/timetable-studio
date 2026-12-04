import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  blockMark, blocks, registerMark, shownTime, dayPlan, dueWords, fileKind, initials, lunch, noticeFrom, noticeTo, noticeWhen, percent, rollHomework,
  standing, standingWords, weekDates,
} from "./portal";
import { StudentHomePage, StudentNow } from "./StudentToday";
import { StudentWeek } from "./StudentWeek";
import { StudentHomework } from "./StudentHomework";
import { NoticeList } from "./parts";
import { StudentAttendance } from "./StudentAttendance";
import { StudentMaterial } from "./StudentMaterial";
import { StudentNotices } from "./StudentNotices";
import { FileProblem } from "./studentFiles";
import type { FileOut } from "../files/types";
import type { Homework, Notice, StudentApi, StudentHome, TodayClass } from "./studentApi";

const TODAY = "2026-10-14"; // a Wednesday
const GRID: StudentHome["grid"] = {
  lunchAfter: 4,
  periods: [
    { n: 1, start: "09:00", end: "09:50" }, { n: 2, start: "09:50", end: "10:40" }, { n: 3, start: "10:50", end: "11:40" },
    { n: 4, start: "11:40", end: "12:30" }, { n: 5, start: "13:10", end: "14:00" }, { n: 6, start: "14:00", end: "14:50" },
  ],
};
const at = (n: number) => GRID.periods.find((p) => p.n === n)!;
const cls = (n: number, subjectName: string, over: Partial<TodayClass> = {}): TodayClass => ({
  period: n, start: at(n).start, end: at(n).end, subjectName, kind: "theory", teacherName: "Ms. Sara", roomName: "Room 101",
  cover: null, mark: null, markedAt: null, ...over,
});
// A double lab, a theory class, then the same subject either side of lunch.
const DAY: TodayClass[] = [
  cls(1, "Programming in C", { kind: "lab", roomName: "Lab 2", mark: "present", markedAt: "09:04" }),
  cls(2, "Programming in C", { kind: "lab", roomName: "Lab 2" }),
  cls(3, "Operating Systems", { teacherName: "Mr. Rohan" }),
  cls(4, "Mathematics"),
  cls(5, "Mathematics"),
];
const fo = (id: string, name: string, over: Partial<FileOut> = {}): FileOut => ({
  id, name, kind: name.split(".").pop()!, mimeType: name.endsWith(".pdf") ? "application/pdf" : "image/jpeg",
  sizeBytes: 2048, caption: "", hasPreview: false, ...over,
});
const hw = (id: string, dueDate: string, dueAt: string, over: Partial<Homework> = {}): Homework => ({
  id, className: "BCA 1st sem · A", subjectName: "Mathematics", title: `Work ${id}`, details: "", dueDate, dueAt, open: true,
  teacherName: "Ms. Sara", createdAt: "2026-10-12T10:00:00Z", updatedAt: "2026-10-12T10:00:00Z", ...over,
});
const notice = (id: string, over: Partial<Notice> = {}): Notice => ({
  id, title: `Notice ${id}`, body: "Short.", until: null, everyone: false, byTeacher: false, authorName: "Registrar",
  to: [{ kind: "class", id: "c1", name: "BCA 1st sem · A" }], createdAt: `${TODAY}T08:00:00Z`, updatedAt: `${TODAY}T08:00:00Z`, ...over,
});
const home = (over: Partial<StudentHome> = {}): StudentHome => ({
  today: TODAY, now: "09:20",
  me: { name: "Aarav Kumar Singh", rollNo: "26BCA235", className: "BCA 1st sem · A", stream: "BCA", year: 1, letter: "A", phone: "98765 43210", email: null, fatherName: "Mr. Singh", hasPhoto: false, fields: [{ label: "Phone", value: "98765 43210" }, { label: "Hostel", value: "Block A" }] },
  requests: 0,
  grid: GRID, todayClasses: DAY,
  week: [{ day: "Wednesday", periods: DAY }, { day: "Monday", periods: [cls(1, "Physics")] }],
  attendance: { present: 31, total: 40, bySubject: [{ subject: "Mathematics", present: 8, total: 12 }], weeks: [], months: [] },
  homework: { open: [hw("today", TODAY, "16:00"), hw("tomorrow", "2026-10-15", "09:00", { subjectName: "Operating Systems" })], past: [] },
  notices: [notice("n1"), notice("n2", { byTeacher: true, authorName: "Mr. Rohan" })],
  material: [{ subject: "Mathematics", items: [{ id: "m1", title: "Unit 1 notes", note: "", teacherName: "Ms. Sara", updatedAt: "2026-10-13T09:00:00Z", files: [fo("f1", "unit1.pdf", { sizeBytes: 204800 })] }] }],
  ...over,
});
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const noop = () => {};
const stubApi: StudentApi = {
  home: async () => home(), doubts: async () => ({ teachers: [], threads: [] }), doubt: async () => { throw new Error("none"); },
  sendDoubt: async () => { throw new Error("none"); }, requests: async () => ({ requests: [] }), answerRequest: async () => ({}),
  photo: async () => null, card: async () => ({ code: "X" }), attendance: async () => ({ rows: [] }), file: async () => new Blob(),
  bell: async () => ({ unread: 0, items: [] }), readBell: async () => ({ unread: 0, items: [] }), readAllBell: async () => ({ unread: 0, items: [] }),
  notifyKinds: async () => ({ categories: [], muted: [] }), mute: async () => ({ categories: [], muted: [] }),
  library: async () => ({ month: null, pace: { daysLeft: 0, perDay: 0 }, days: [] }),
};

describe("the student's day", () => {
  it("shows a double lab as one class but never joins across lunch", () => {
    const b = blocks(DAY, GRID.lunchAfter);
    expect(b.map((x) => [x.first, x.last])).toEqual([[1, 2], [3, 3], [4, 4], [5, 5]]);
    expect(b[0].end).toBe("10:40");
  });

  it("knows what is on now, what is next and when the day is done", () => {
    expect(dayPlan(DAY, "08:30").state).toBe("before");
    const on = dayPlan(DAY, "09:20", GRID.lunchAfter);
    expect(on.state).toBe("during");
    expect(on.current?.subjectName).toBe("Programming in C");
    expect(on.minutesLeft).toBe(80);
    expect(on.next?.subjectName).toBe("Operating Systems");
    expect(dayPlan(DAY, "10:45", GRID.lunchAfter)).toMatchObject({ state: "between", next: { subjectName: "Operating Systems" } });
    expect(dayPlan(DAY, "15:00", GRID.lunchAfter)).toMatchObject({ state: "after", doneAt: "14:00" });
    expect(dayPlan([], "10:00").state).toBe("none");
  });

  it("carries the present mark from the first half of a double class", () => {
    const [lab] = blocks(DAY, GRID.lunchAfter);
    expect(blockMark(lab, "10:00")).toEqual({ mark: "present", at: "09:04" });
  });

  it("finds lunch between the periods either side of it", () => {
    expect(lunch(GRID)).toEqual({ after: 4, start: "12:30", end: "13:10" });
    expect(lunch({ ...GRID, lunchAfter: 1 })).toBeNull(); // no gap after period 1
  });

  it("gives the week that holds today, and on Sunday the coming one", () => {
    expect(weekDates(TODAY)[0]).toEqual({ day: "Monday", date: "2026-10-12" });
    expect(weekDates("2026-10-18")[0]).toEqual({ day: "Monday", date: "2026-10-19" });
    expect(weekDates(TODAY)).toHaveLength(6);
  });
});

describe("attendance and the 75% rule", () => {
  it("shows a marked time as plain hours and minutes", () => {
    expect(shownTime("09:04")).toBe("09:04");
    expect(shownTime("9:04")).toBe("09:04");
    expect(shownTime("13:02:45")).toBe("13:02");
    expect(shownTime("2026-10-14T09:04:00+05:30")).toBe("09:04");
    expect(shownTime(null)).toBe("");
  });


  it("says how many more can be missed, or must be attended", () => {
    expect(percent(31, 40)).toBe(78);
    expect(percent(0, 0)).toBeNull();
    expect(standing(31, 40)).toEqual({ ok: true, miss: 1, attend: 0 }); // 31/41 still 75.6%
    expect(standing(30, 40)).toEqual({ ok: true, miss: 0, attend: 0 });
    expect(standing(20, 40)).toEqual({ ok: false, miss: 0, attend: 40 }); // 60/80 = 75%
    expect(standingWords(30, 40)).toMatch(/Right at 75%/);
    expect(standingWords(31, 40)).toBe("Above 75%"); // never "you can miss n more"
    expect(standingWords(20, 40)).toMatch(/attend the next 40/);
    expect(standingWords(0, 0)).toBe("No classes counted yet");
  });
});

describe("homework rolls over with the clock", () => {
  const list = home().homework;
  it("in the morning shows today's homework first", () => {
    const r = rollHomework(list, TODAY, "08:00");
    expect(r.groups.map((g) => g.date)).toEqual([TODAY, "2026-10-15"]);
    expect(r.past).toHaveLength(0);
  });
  it("once it is due, moves it to the short list and leads with the next day", () => {
    const r = rollHomework(list, TODAY, "17:00");
    expect(r.groups.map((g) => g.date)).toEqual(["2026-10-15"]);
    expect(r.past.map((h) => h.id)).toEqual(["today"]);
  });
  it("words the due time plainly", () => {
    expect(dueWords(hw("a", TODAY, "16:00"), TODAY)).toBe("Due today · 16:00");
    expect(dueWords(hw("b", "2026-10-15", "09:00"), TODAY)).toBe("Due tomorrow · 09:00");
  });
});

describe("notices and files", () => {
  it("says who a notice is from and who it is for", () => {
    expect(noticeFrom(notice("a"))).toBe("Registrar · Office");
    expect(noticeFrom(notice("b", { byTeacher: true, authorName: "Mr. Rohan" }))).toBe("Mr. Rohan");
    expect(noticeTo(notice("c", { everyone: true }))).toBe("Everyone");
    expect(noticeTo(notice("d"))).toBe("BCA 1st sem · A");
  });
  it("cuts a long notice until it is opened", () => {
    const html = renderToStaticMarkup(<NoticeList notices={[notice("long", { body: "x".repeat(200) })]} today={TODAY} />);
    expect(html).toContain("s-n-body cut");
    expect(html).toContain("Read all");
  });
  it("a notice posted just after midnight is today's, and material says the day it was shared on the local clock", () => {
    const night = new Date(2026, 9, 14, 1, 8).toISOString(); // Wed 14 Oct, 01:08 here; still the 13th in UTC
    expect(noticeWhen(notice("night", { createdAt: night }), TODAY)).toBe("Today");
    const h = home({ material: [{ subject: "Mathematics", items: [{ id: "m9", title: "Unit 9", note: "", teacherName: "Ms. Sara", updatedAt: night, files: [fo("a", "unit9.pdf")] }] }] });
    expect(text(renderToStaticMarkup(<StudentMaterial home={h} />))).toContain("Ms. Sara · Wed 14 Oct");
  });
  it("names file kinds and initials", () => {
    expect(fileKind("application/pdf", "a.pdf")).toBe("PDF");
    expect(fileKind("application/vnd.ms-powerpoint", "deck.ppt")).toBe("PPT");
    expect(initials("Aarav Kumar Singh")).toBe("AS");
  });
});

describe("the pages", () => {
  it("Attendance counts by subject first and offers week and month", () => {
    const html = renderToStaticMarkup(<StudentAttendance home={home()} api={{} as StudentApi} stamp={0} />);
    const t = text(html);
    expect(t).toContain("31 of 40 classes");
    expect(t).toContain("By subject");
    expect(t).toMatch(/Subject Week Month/);
    expect(html).toMatch(/aria-pressed="true"[^>]*>Subject</);
    expect(t).toContain("8 of 12");
  });

  it("Attendance offers no switch before any class is counted", () => {
    const none = home({ attendance: { present: 0, total: 0, bySubject: [], weeks: [], months: [] } });
    const t = text(renderToStaticMarkup(<StudentAttendance home={none} api={{} as StudentApi} stamp={0} />));
    expect(t).toContain("No classes counted yet.");
    expect(t).not.toMatch(/Subject Week Month/);
  });

  it("Now shows the class on now with the student's mark, the day strip and the three actions", () => {
    const doubts = { teachers: [{ ref: "t1", name: "Ms. Sara", subjects: ["Mathematics"] }], threads: [] };
    const t = text(renderToStaticMarkup(<StudentNow home={home()} today={TODAY} now="09:20" go={noop} doubts={doubts} />));
    expect(t).toContain("Good morning, Aarav");
    expect(t).toMatch(/On now .*09:00–10:40 · 80 min left/);
    expect(t).toContain("Programming in C — Lab");
    expect(t).toContain("You're marked present · 09:04");
    expect(t).toMatch(/Your day .*09:00 Programming in C/);
    expect(t).toMatch(/Lunch · 12:30–13:10/);
    expect(t).toContain("Ask a doubt");
    expect(t).toContain("Homework");
    expect(t).toContain("Material");
    expect(t).not.toMatch(/can miss/i);
  });

  it("Now offers no doubt button when the class teacher is not on the doubts list", () => {
    const t = text(renderToStaticMarkup(<StudentNow home={home()} today={TODAY} now="09:20" go={noop} doubts={{ teachers: [], threads: [] }} />));
    expect(t).not.toContain("Ask a doubt");
  });

  it("Now in the evening says classes are over", () => {
    const t = text(renderToStaticMarkup(<StudentNow home={home()} today={TODAY} now="18:30" go={noop} doubts={null} />));
    expect(t).toContain("Good evening");
    expect(t).toContain("Classes are over for today");
    expect(t).not.toContain("Ask a doubt");
  });

  it("Home shows the profile, attendance, notices and homework", () => {
    const t = text(renderToStaticMarkup(<StudentHomePage home={home()} api={stubApi} today={TODAY} now="09:20" go={noop} viewing={false} onChanged={noop} />));
    expect(t).toContain("Aarav Kumar Singh");
    expect(t).toContain("26BCA235");
    expect(t).toContain("98765 43210");
    expect(t).toContain("Block A");
    expect(t).not.toContain("Mr. Singh");
    expect(t).toContain("Above 75%");
    expect(t).not.toMatch(/can miss/i);
    expect(t).toContain("Work today");
    expect(t).toContain("Unit 1 notes");
  });

  it("what the office asks has one name on Home and Notices, and an empty one never says nothing is waiting while homework is", () => {
    const t = text(renderToStaticMarkup(<StudentHomePage home={home({ requests: 0 })} api={stubApi} today={TODAY} now="09:20" go={noop} viewing={false} onChanged={noop} />));
    expect(t).toContain("From the office");
    expect(t).not.toContain("To do");
    expect(t).not.toMatch(/Nothing is waiting/);
    expect(t).toContain("The office is not waiting on anything from you.");
    const n = text(renderToStaticMarkup(<StudentNotices home={home({ requests: 1 })} api={stubApi} today={TODAY} viewing={false} onChanged={noop} />));
    expect(n).toContain("From the office");
    expect(n).not.toContain("Asked of you");
  });

  it("each page is called what its tab is called", () => {
    expect(renderToStaticMarkup(<StudentMaterial home={home()} />)).toContain("<h1>Material</h1>");
    expect(renderToStaticMarkup(<StudentNotices home={home()} api={stubApi} today={TODAY} viewing={false} onChanged={noop} />)).toContain("<h1>Notices</h1>");
  });

  it("Homework lists by due day and keeps passed work as a short list", () => {
    const t = text(renderToStaticMarkup(<StudentHomework home={home()} today={TODAY} now="18:30" />));
    expect(t).toMatch(/Tomorrow .*Work tomorrow/);
    expect(t).toMatch(/Already due .*Work today/);
  });

  it("Study material shows every file of a post with its caption, and a kind badge for a picture with no small copy", () => {
    const files = [
      fo("a", "board.jpg", { hasPreview: true, caption: "The board after class" }),
      fo("b", "scan.jpg", { caption: "Scanned page" }),
      fo("c", "unit2.pdf", { caption: "Read first", sizeBytes: 204800 }),
    ];
    const h = home({ material: [{ subject: "Mathematics", items: [{ id: "m2", title: "Unit 2", note: "For Friday", teacherName: "Ms. Sara", updatedAt: "2026-10-13T09:00:00Z", files }] }] });
    const html = renderToStaticMarkup(<StudentMaterial home={h} />);
    const t = text(html);
    for (const x of ["Unit 2", "For Friday", "The board after class", "Scanned page", "Read first", "scan.jpg", "unit2.pdf", "200 KB", "3 files"]) expect(t).toContain(x);
    expect(html.match(/class="fl-line"/g)).toHaveLength(2);
    // The picture with no small copy shows its kind in the place of a picture.
    expect(html).toMatch(/fp-k-img[^>]*>JPG</);
    expect(html).not.toContain("<img");
  });

  it("Study material still says so when nothing has been shared", () => {
    expect(text(renderToStaticMarkup(<StudentMaterial home={home({ material: [] })} />))).toContain("Nothing shared yet");
  });

  it("Homework shows the files the teacher attached, and none when an older reply has no files", () => {
    const withFiles = hw("f", TODAY, "16:00", { files: [fo("a", "sheet.pdf", { caption: "Questions 1 to 5" })] });
    const t = text(renderToStaticMarkup(<StudentHomework home={home({ homework: { open: [withFiles, hw("plain", TODAY, "17:00")], past: [] } })} today={TODAY} now="09:00" />));
    expect(t).toContain("sheet.pdf");
    expect(t).toContain("Questions 1 to 5");
    expect(t).toContain("Work plain");
  });

  it("asks for a file of a post by the post's own address, the small copy only when wanted", async () => {
    const { filePath, keptName } = await import("./studentApi");
    expect(filePath({ area: "material", id: "m 1" }, "f/1")).toBe("/api/student/material/m%201/files/f%2F1");
    expect(filePath({ area: "homework", id: "h1" }, "f1", { inline: true, preview: true })).toBe("/api/student/homework/h1/files/f1?inline=1&preview=1");
    expect(keptName("f1")).toBe("f1");
    expect(keptName("f1", { preview: true })).toBe("f1:p");
  });

  it("Timetable has six days, today chosen, and marks the class on now", () => {
    const html = renderToStaticMarkup(<StudentWeek home={home()} today={TODAY} now="11:00" />);
    expect(html.match(/<section class="s-day/g)).toHaveLength(6);
    expect(html).toMatch(/class="s-day on is-today" aria-label="Wednesday"/);
    expect(html).toContain("On now");
    expect(html).toContain("Lunch 12:30–13:10");
    expect(text(html)).toContain("No classes"); // Tuesday has none
  });
});

describe("the student's card details", async () => {
  const { StudentCard } = await import("./StudentCard");
  const card = (fields: { label: string; value: string }[]) => {
    const h = home();
    return renderToStaticMarkup(<StudentCard home={{ ...h, me: { ...h.me, fields } }} api={stubApi} viewing={false} details />);
  };
  it("lists the fields the office put on the card, in order", () => {
    const t = text(card([{ label: "Phone", value: "98765 43210" }, { label: "Hostel", value: "Block A" }]));
    expect(t).toContain("Phone 98765 43210");
    expect(t.indexOf("Hostel")).toBeGreaterThan(t.indexOf("Phone"));
  });
  it("shows no details block, and no father's name, unless the office chose it", () => {
    const html = card([]);
    expect(html).not.toContain("s-idcard-facts");
    expect(text(html)).not.toContain("Father");
  });
});

describe("a row of the register list", () => {
  const row = { present: false, open: false, markedAt: null };
  it("says the register is being taken while the class is still on, not Absent", () => {
    expect(registerMark({ ...row, open: true })).toEqual({ tone: "open", text: "Being taken" });
    expect(registerMark(row)).toEqual({ tone: "out", text: "Absent" });
    expect(registerMark({ ...row, present: true, markedAt: "09:03" })).toEqual({ tone: "in", text: "Present · 09:03" });
  });
  it("an older kept copy without the flag still reads as before", () => {
    expect(registerMark({ present: false, markedAt: null })).toEqual({ tone: "out", text: "Absent" });
  });
});

describe("a file that would not open", () => {
  it("says so on its own line with a Close, never the page's Try again", () => {
    const html = renderToStaticMarkup(<FileProblem text="That file is no longer there" onClose={() => {}} />);
    expect(html).toContain('role="alert"');
    expect(html).toContain("That file is no longer there");
    expect(html).toContain(">Close<");
    expect(html).not.toContain("Try again");
    expect(renderToStaticMarkup(<FileProblem text={null} onClose={() => {}} />)).toBe("");
  });
});
