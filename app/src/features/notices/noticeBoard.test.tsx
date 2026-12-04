import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  addDays, audienceText, classesByStream, draftOf, draftProblem, emptyDraft, lastDay, payload, showing, toggleClass, toggleStream,
  type Notice, type Targets,
} from "./noticeBoard";
import { NoticeTable, WhoSees } from "./NoticeBoardPage";
import { describe as auditDescribe, actionLabel } from "../admin/auditText";

const TODAY = "2026-10-14";
const TARGETS: Targets = {
  streams: [{ id: "s-bca", name: "BCA", code: "BCA" }, { id: "s-bsc", name: "BSc IT", code: "BSCIT" }, { id: "s-none", name: "Empty", code: "E" }],
  classes: [
    { id: "c-a", name: "BCA 1st sem · A", streamId: "s-bca", year: 1 },
    { id: "c-b", name: "BCA 1st sem · B", streamId: "s-bca", year: 1 },
    { id: "c-x", name: "BSc IT 1st sem · A", streamId: "s-bsc", year: 1 },
  ],
};
const notice = (over: Partial<Notice> = {}): Notice => ({
  id: "n1", title: "College closed on Friday", body: "For the festival.", until: null, everyone: true, byTeacher: false,
  authorName: "Registrar", to: [], createdAt: `${TODAY}T05:00:00Z`, updatedAt: `${TODAY}T05:00:00Z`, ...over,
});
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("what the office may post", () => {
  it("needs a heading and an audience, and a new last day within a year", () => {
    const d = { ...emptyDraft(), title: "Exam timetable out" };
    expect(draftProblem(emptyDraft(), TODAY)).toMatch(/heading/);
    expect(draftProblem(d, TODAY)).toMatch(/all students, a stream, a class, students or teachers/);
    expect(draftProblem({ ...d, everyone: true }, TODAY)).toBeNull();
    expect(draftProblem({ ...d, title: "x".repeat(141), everyone: true }, TODAY)).toMatch(/140/);
    expect(draftProblem({ ...d, body: "x".repeat(4001), everyone: true }, TODAY)).toMatch(/4000/);
    expect(draftProblem({ ...d, classIds: ["c-a"], until: "2026-10-13" }, TODAY)).toMatch(/past/);
    expect(draftProblem({ ...d, classIds: ["c-a"], until: addDays(TODAY, 367) }, TODAY)).toMatch(/a year/);
    // A last day that has passed may stay as it was when other things are changed.
    expect(draftProblem({ ...d, classIds: ["c-a"], until: "2026-10-01" }, TODAY, "2026-10-01")).toBeNull();
  });

  it("sends everyone or the chosen streams and classes, never both", () => {
    const d = { ...emptyDraft(), title: " Hi ", everyone: true, streamIds: ["s-bca"], classIds: ["c-x"] };
    expect(payload(d)).toEqual({ title: "Hi", body: "", until: null, everyone: true, streamIds: [], classIds: [], studentIds: [], teacherIds: [] });
    expect(payload({ ...d, everyone: false }).classIds).toEqual(["c-x"]);
  });

  it("a whole stream covers its classes; a class choice turns off Everyone", () => {
    const d = { ...emptyDraft(), classIds: ["c-a", "c-x"] };
    const s = toggleStream(d, "s-bca", TARGETS);
    expect(s).toMatchObject({ streamIds: ["s-bca"], classIds: ["c-x"] });
    expect(toggleStream(s, "s-bca", TARGETS).streamIds).toEqual([]);
    expect(toggleClass({ ...emptyDraft(), everyone: true }, "c-b")).toMatchObject({ everyone: false, classIds: ["c-b"] });
  });

  it("opens a notice's own audience when changing it", () => {
    const n = notice({ everyone: false, to: [{ kind: "stream", id: "s-bca", name: "BCA" }, { kind: "class", id: "c-x", name: "BSc IT 1st sem · A" }] });
    expect(draftOf(n)).toMatchObject({ everyone: false, streamIds: ["s-bca"], classIds: ["c-x"], until: "" });
    expect(audienceText(n)).toBe("BCA, BSc IT 1st sem · A");
    expect(classesByStream(TARGETS).map((g) => g.stream.id)).toEqual(["s-bca", "s-bsc"]);
  });

  it("knows how long a notice stays up", () => {
    expect(lastDay(notice({ until: "2026-10-20" }))).toBe("2026-10-20");
    expect(lastDay(notice())).toBe(addDays(TODAY, 90));
    expect(showing(notice({ until: "2026-10-13" }), TODAY)).toBe(false);
  });
});

describe("the page", () => {
  it("lists notices; a teacher's can be removed here but not changed", () => {
    const html = renderToStaticMarkup(<NoticeTable today={TODAY} onChange={() => {}} onRemove={() => {}} items={[
      notice(),
      notice({ id: "n2", title: "Lab record due", everyone: false, byTeacher: true, authorName: "Ms. Sara", to: [{ kind: "class", id: "c-a", name: "BCA 1st sem · A" }] }),
      notice({ id: "n3", title: "Old", until: "2026-10-01" }),
    ]} />);
    const rows = html.split("<tr>").slice(2);
    expect(rows[0]).toContain(">Change</button>");
    expect(rows[1]).not.toContain(">Change</button>");
    expect(rows[1]).toContain(">Remove</button>");
    expect(text(rows[1])).toContain("Teacher, for their class");
    expect(text(rows[0])).toContain("90 days from posting");
    expect(text(rows[2])).toContain("Taken down");
  });

  it("greys out a stream's classes once the whole stream is chosen", () => {
    const html = renderToStaticMarkup(<WhoSees targets={TARGETS} onChange={() => {}} draft={{ ...emptyDraft(), streamIds: ["s-bca"] }} />);
    expect(html).toMatch(/aria-pressed="true"[^>]*>All of BCA/);
    expect(html).toMatch(/aria-pressed="true" disabled="">BCA 1st sem · B/);
    expect(html).toMatch(/aria-pressed="false">BSc IT 1st sem · A/);
    expect(html).not.toContain("Empty");
  });

  it("words notice and homework entries in the audit log", () => {
    expect(actionLabel("notice.delete")).toBe("Notice removed");
    expect(auditDescribe("notice.delete", { title: "Lab", to: "BCA 1st sem · A", byTeacher: true })).toBe("“Lab” for BCA 1st sem · A (a teacher's notice)");
    expect(auditDescribe("homework.create", { title: "Ex 4", className: "BCA 1st sem · A", subjectName: "Maths", dueDate: "2026-10-15" }))
      .toBe("“Ex 4” · BCA 1st sem · A · Maths, due 2026-10-15");
  });
});
