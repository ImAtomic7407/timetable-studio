import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  addDays, dayWords, dueChoices, dueProblem, homeworkBody, homeworkChange, homeworkPost, homeworkProblem, noticeChange, noticeClassIds, noticeProblem, noticeShowText, pairLabel, pairs,
  pickerClasses, restoreHomework, splitHomework, type BoardClass, type MyHomework, type MyNotice,
} from "./homework";
import { HomeworkBoard, HomeworkRow, NoticeRow, PostForm, WaitingHomework } from "./TeacherHomework";
import type { OutboxItem } from "../../native/outbox";
import type { FileOut } from "../files/types";

const TODAY = "2026-10-14"; // a Wednesday
const CLASSES: BoardClass[] = [
  { id: "bca1a", sectionId: "sec-a", name: "BCA 1st sem · A", stream: "BCA", year: 1, subjects: [
    { id: "c", name: "Programming in C", kind: "theory", next: [TODAY, "2026-10-15", "2026-10-19"] },
    { id: "clab", name: "Programming in C", kind: "lab", next: [] },
  ] },
  { id: "bca3b", sectionId: "sec-b", name: "BCA 3rd sem · B", stream: "BCA", year: 2, subjects: [
    { id: "os", name: "Operating Systems", kind: "theory", next: ["2026-10-16"] },
  ] },
];
const hw = (id: string, dueDate: string, open: boolean, over: Partial<MyHomework> = {}): MyHomework => ({
  id, classId: "bca1a", className: "BCA 1st sem · A", subjectId: "c", subjectName: "Programming in C", title: `Work ${id}`,
  details: "", files: [], dueDate, dueAt: "09:00", open, createdAt: "2026-10-10T08:00:00Z", updatedAt: "2026-10-10T08:00:00Z", ...over,
});
const fo = (id: string, name: string, caption = ""): FileOut => ({
  id, name, kind: name.split(".").pop()!, mimeType: name.endsWith(".pdf") ? "application/pdf" : "image/png", sizeBytes: 2048, caption, hasPreview: false,
});
const notice = (over: Partial<MyNotice> = {}): MyNotice => ({
  id: "n1", title: "Class test on Monday", body: "Units 1 and 2.", until: null,
  to: [{ kind: "class", id: "sec-a", name: "BCA 1st sem · A" }], createdAt: `${TODAY}T08:00:00Z`, updatedAt: `${TODAY}T08:00:00Z`, ...over,
});
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const noop = () => {};

describe("choosing what the homework is for", () => {
  it("offers one choice per class and subject, labs named as such", () => {
    const p = pairs(CLASSES);
    expect(p.map(pairLabel)).toEqual([
      "BCA 1st sem · A · Programming in C", "BCA 1st sem · A · Programming in C (lab)", "BCA 3rd sem · B · Operating Systems",
    ]);
    expect(p[0].key).toBe("bca1a|c");
  });

  it("offers the subject's next classes as due days", () => {
    expect(dueChoices(CLASSES[0].subjects[0], TODAY)).toEqual([
      { date: TODAY, label: "Today", hint: "next class" },
      { date: "2026-10-15", label: "Tomorrow", hint: "class after" },
      { date: "2026-10-19", label: dayWords("2026-10-19", TODAY), hint: "class after" },
    ]);
    expect(dueChoices(CLASSES[0].subjects[1], TODAY)).toEqual([]);
  });
});

describe("what the form refuses", () => {
  const pair = pairs(CLASSES)[0];
  it("homework needs a class, a line, and a due day not past and not too far", () => {
    expect(homeworkProblem({ pair: undefined, title: "x", details: "", dueDate: TODAY }, TODAY)).toMatch(/class and subject/);
    expect(homeworkProblem({ pair, title: "  ", details: "", dueDate: TODAY }, TODAY)).toMatch(/what the homework is/);
    expect(homeworkProblem({ pair, title: "x".repeat(141), details: "", dueDate: TODAY }, TODAY)).toMatch(/140/);
    expect(homeworkProblem({ pair, title: "x", details: "y".repeat(2001), dueDate: TODAY }, TODAY)).toMatch(/2000/);
    expect(homeworkProblem({ pair, title: "x", details: "", dueDate: "" }, TODAY)).toMatch(/when it is due/);
    expect(dueProblem("2026-10-13", TODAY)).toMatch(/past/);
    expect(dueProblem(addDays(TODAY, 121), TODAY)).toMatch(/120 days/);
    expect(homeworkProblem({ pair, title: "Exercise 4.2", details: "", dueDate: addDays(TODAY, 120) }, TODAY)).toBeNull();
  });

  it("a notice needs a heading and a class; a new last day cannot be past, an old one may stay", () => {
    expect(noticeProblem({ title: "", body: "", until: "", classIds: ["bca1a"] }, TODAY)).toMatch(/heading/);
    expect(noticeProblem({ title: "Test", body: "z".repeat(4001), until: "", classIds: ["bca1a"] }, TODAY)).toMatch(/4000/);
    expect(noticeProblem({ title: "Test", body: "", until: "", classIds: [] }, TODAY)).toMatch(/one class/);
    expect(noticeProblem({ title: "Test", body: "", until: "2026-10-01", classIds: ["bca1a"] }, TODAY)).toMatch(/past/);
    expect(noticeProblem({ title: "Test", body: "", until: "2026-10-01", classIds: ["bca1a"] }, TODAY, "2026-10-01")).toBeNull();
  });

  it("a change leaves the last day out when it was not touched, so a passed one is not refused", () => {
    const d = { title: " Fixed typo ", body: " b ", until: "2026-10-01", ids: ["bca1a"], idsTouched: false };
    expect(noticeChange(d, "2026-10-01")).toEqual({ title: "Fixed typo", body: "b" });
    expect(noticeChange({ ...d, until: "" }, "2026-10-01")).toEqual({ title: "Fixed typo", body: "b", until: null });
    expect(noticeChange({ ...d, until: "2026-12-01" }, null)).toEqual({ title: "Fixed typo", body: "b", until: "2026-12-01" });
    expect(noticeChange({ ...d, until: "", idsTouched: true }, null)).toEqual({ title: "Fixed typo", body: "b", classIds: ["bca1a"] });
  });
});

describe("what homework sends", () => {
  it("with no files sends an empty list, not a missing one, and trims the texts", () => {
    expect(homeworkBody({ classId: "bca1a", subjectId: "c", title: " Exercise 4.2 ", details: "  ", dueDate: TODAY }, [])).toEqual({
      classId: "bca1a", subjectId: "c", title: "Exercise 4.2", details: "", dueDate: TODAY, files: [],
    });
  });
  it("names its files in order with their captions", () => {
    const files = [{ uploadId: "u1", caption: "Page 1" }, { fileId: "f9", caption: "" }];
    expect(homeworkBody({ classId: "a", subjectId: "c", title: "T", details: "", dueDate: TODAY }, files).files).toEqual(files);
    expect(homeworkChange({ title: " T ", details: " d ", dueDate: TODAY }, files)).toEqual({ title: "T", details: "d", dueDate: TODAY, files });
  });
});

describe("files on homework", () => {
  const form = () => renderToStaticMarkup(<PostForm classes={CLASSES} today={TODAY} onHomework={noop} onNotice={noop} />);
  it("the form takes files but does not ask for one, and says the details go with every file", () => {
    const t = text(form());
    expect(t).toContain("Details · shown with every file");
    expect(t).toContain("Drop files here or choose them");
    expect(t).not.toContain("At least one file is needed");
  });
  it("a homework row lists each file with its caption and counts them", () => {
    const row = (h: MyHomework) => text(renderToStaticMarkup(<HomeworkRow h={h} today={TODAY} onChanged={noop} onRemoved={noop} say={noop} />));
    const t = row(hw("w", "2026-10-15", true, { files: [fo("f1", "sheet.pdf", "Questions"), fo("f2", "figure.png")] }));
    expect(t).toContain("2 files");
    for (const n of ["sheet.pdf", "figure.png", "Questions"]) expect(t).toContain(n);
    expect(row(hw("w", "2026-10-15", true))).not.toMatch(/\bfiles?\b/);
  });
});

describe("homework kept on the phone until it goes", () => {
  const file = { blob: new Blob(["sheet"], { type: "application/pdf" }), name: "sheet.pdf", caption: "Questions", preview: null };
  const item = (key: string, over: Partial<OutboxItem> = {}): OutboxItem => ({
    key, fileName: "sheet.pdf", mimeType: "application/pdf", sizeBytes: 5, title: "Exercise 4.2", note: "", classIds: ["bca1a"], madeAt: "2026-10-14T08:00:00Z",
    post: { area: "homework", label: "BCA 1st sem · A · Programming in C", body: { classId: "bca1a", subjectId: "c", title: "Exercise 4.2", details: "", dueDate: "2026-10-15" },
      files: [{ name: "sheet.pdf", mimeType: "application/pdf", sizeBytes: 5, caption: "Questions", previewSize: 0 }, { name: "b.png", mimeType: "image/png", sizeBytes: 3, caption: "", previewSize: 0 }] },
    ...over,
  });

  it("the post to keep has the texts without files, the files in order, and the class words for its row", () => {
    const d = homeworkPost({ classId: "bca1a", subjectId: "c", title: " Exercise 4.2 ", details: " Do all ", dueDate: "2026-10-15" }, [file], "BCA 1st sem · A · Programming in C");
    expect(d).toEqual({
      area: "homework", label: "BCA 1st sem · A · Programming in C", files: [file],
      body: { classId: "bca1a", subjectId: "c", title: "Exercise 4.2", details: "Do all", dueDate: "2026-10-15" },
    });
    expect(d.body).not.toHaveProperty("files");
  });

  it("Change date puts the class, subject, words and files back in the form, with the old day left for the teacher to choose again", () => {
    const d = homeworkPost({ classId: "bca1a", subjectId: "c", title: "Exercise 4.2", details: "Do all", dueDate: "2026-10-12" }, [file], "x");
    expect(restoreHomework(d, pairs(CLASSES), TODAY)).toEqual({ pairKey: "bca1a|c", title: "Exercise 4.2", details: "Do all", due: "" });
    const later = homeworkPost({ classId: "bca1a", subjectId: "c", title: "T", details: "", dueDate: "2026-10-16" }, [file], "x");
    expect(restoreHomework(later, pairs(CLASSES), TODAY)?.due).toBe("2026-10-16");
    const gone = homeworkPost({ classId: "nope", subjectId: "c", title: "T", details: "", dueDate: "2026-10-16" }, [file], "x");
    expect(restoreHomework(gone, pairs(CLASSES), TODAY)).toMatchObject({ pairKey: "", title: "T" });
  });

  it("a kept post reads 'Waiting to send' with its class, files and day, and can be deleted", () => {
    const html = renderToStaticMarkup(<WaitingHomework items={[item("k1")]} today={TODAY} onChangeDate={noop} onDelete={noop} />);
    const t = text(html);
    expect(t).toContain("Waiting to send");
    expect(t).toContain("Exercise 4.2");
    expect(t).toContain("BCA 1st sem · A · Programming in C");
    expect(t).toContain("2 files");
    expect(t).toContain("Tomorrow");
    expect(t).toContain("Delete");
    expect(t).not.toContain("Change date");
    expect(t).not.toMatch(/offline|sync|server/i);
  });

  it("one the college refused for its due day says so and offers Change date", () => {
    const t = text(renderToStaticMarkup(
      <WaitingHomework items={[item("k2", { answer: { status: 422, message: "The due date cannot be in the past" } })]} today={TODAY} onChangeDate={noop} onDelete={noop} />,
    ));
    expect(t).toContain("Not sent: due date passed");
    expect(t).toContain("Change date");
    expect(t).not.toContain("Waiting to send");
  });

  it("is shown above the coming work, and 'No homework due' is not said while one waits", () => {
    const t = text(renderToStaticMarkup(
      <HomeworkBoard classes={CLASSES} today={TODAY} homework={[]} notices={[]} say={noop} putHw={noop} dropHw={noop} putNotice={noop} dropNotice={noop}
        waiting={[item("k1")]} onChangeDate={noop} onDropWaiting={noop} onPosted={noop} />,
    ));
    expect(t).toContain("Waiting to send");
    expect(t).not.toContain("No homework due");
  });
});

describe("lists", () => {
  it("puts coming homework soonest first and passed work newest first", () => {
    const { coming, past } = splitHomework([hw("b", "2026-10-16", true), hw("a", TODAY, true), hw("old", "2026-10-01", false), hw("y", "2026-10-13", false)]);
    expect(coming.map((h) => h.id)).toEqual(["a", "b"]);
    expect(past.map((h) => h.id)).toEqual(["y", "old"]);
  });

  it("ticks a notice's classes again from their class-list ids", () => {
    expect(noticeClassIds(notice(), CLASSES)).toEqual(["bca1a"]);
    expect(noticeClassIds(notice({ to: [{ kind: "class", id: "gone", name: "Old class" }] }), CLASSES)).toEqual([]);
    expect(pickerClasses(CLASSES)[0]).toEqual({ id: "bca1a", name: "BCA 1st sem · A", year: 1, stream: "BCA", subjects: ["Programming in C", "Programming in C"] });
  });

  it("says how long a notice stays on the board", () => {
    expect(noticeShowText(notice(), TODAY)).toMatch(/^Showing until /);
    expect(noticeShowText(notice({ until: "2026-10-20" }), TODAY)).toMatch(/Showing until Tue 20 Oct/);
    expect(noticeShowText(notice({ createdAt: "2026-06-01T08:00:00Z" }), TODAY)).toBe("Off the board");
  });

  it("counts a notice's days on the local clock, also one posted just after midnight", () => {
    // Posted at 01:08 here on 16 Jul (still 15 Jul in UTC): its 90 days run to 14 Oct, today.
    const night = new Date(2026, 6, 16, 1, 8).toISOString();
    expect(noticeShowText(notice({ createdAt: night }), TODAY)).toBe("Showing until Wed 14 Oct");
    const posted = new Date(2026, 9, 14, 1, 8).toISOString();
    const html = renderToStaticMarkup(<NoticeRow n={notice({ createdAt: posted })} classes={CLASSES} today={TODAY} onChanged={() => {}} onRemoved={() => {}} />);
    expect(html.replace(/<[^>]+>/g, " ")).toContain("Posted Wed 14 Oct");
  });
});

describe("the Homework tab", () => {
  it("shows the form, coming work, a short list of passed work and the teacher's notices", () => {
    const html = renderToStaticMarkup(
      <HomeworkBoard classes={CLASSES} today={TODAY} say={noop} putHw={noop} dropHw={noop} putNotice={noop} dropNotice={noop}
        homework={[hw("soon", "2026-10-15", true, { details: "Bring the lab record." }), hw("done", "2026-10-13", false)]} notices={[notice()]} />,
    );
    const t = text(html);
    expect(html).toContain('aria-pressed="true">Homework</button>');
    expect(t).toContain("BCA 3rd sem · B · Operating Systems");
    expect(t).toMatch(/Coming up 1 .*Tomorrow by 09:00 Work soon BCA 1st sem · A · Programming in C Bring the lab record\./);
    expect(t).toMatch(/Already due .*Work done/);
    expect(t).toMatch(/Your notices 1 Class test on Monday/);
    expect(t).toContain("For BCA 1st sem · A");
    // Nothing chosen yet, so nothing can be sent and no warning is shown.
    expect(html).toMatch(/<button class="tb primary" type="submit" disabled="">Set homework/);
    expect(t).not.toContain("Choose the class and subject.");
  });

  it("says so when nothing is set yet", () => {
    const t = text(renderToStaticMarkup(
      <HomeworkBoard classes={CLASSES} today={TODAY} homework={[]} notices={[]} say={noop} putHw={noop} dropHw={noop} putNotice={noop} dropNotice={noop} />,
    ));
    expect(t).toContain("No homework due");
    expect(t).toContain("No notices yet");
    expect(t).not.toContain("Already due");
  });
});
