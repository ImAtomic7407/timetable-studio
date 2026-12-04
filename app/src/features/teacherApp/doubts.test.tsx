import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { lineOf, newCount, replyText, showsDoubts, stateOf, threadActions, unreadTotal, whenText, MAX_REPLY } from "./doubts";
import { Counts, Inbox } from "./TeacherDoubts";
import type { DoubtRow, DoubtsList } from "./doubts";

const row = (id: string, over: Partial<DoubtRow> = {}): DoubtRow => ({
  id, studentName: "Aarav Singh", rollNo: "26BCA235", className: "BCA 1st sem · A", hasPhoto: false,
  last: "Sir, what is a pointer?", lastAt: "2026-11-18T08:02:00Z", lastFrom: "student", unread: true, answered: false, paused: false, ...over,
});
describe("teacher doubts rules", () => {
  it("shows the tab with the permission, or while viewing as", () => {
    expect(showsDoubts(["doubts.answer"], false)).toBe(true);
    expect(showsDoubts(["homework.post"], false)).toBe(false);
    expect(showsDoubts(null, false)).toBe(false);
    expect(showsDoubts(null, true)).toBe(true);
  });
  it("limits the reply text", () => {
    expect(replyText("  ok ")).toBe("ok");
    expect(replyText("  ")).toBeNull();
    expect(replyText("x".repeat(MAX_REPLY + 1))).toBeNull();
  });
  it("words rows and actions", () => {
    expect(lineOf(row("1", { lastFrom: "teacher", last: "Yes" }))).toBe("You: Yes");
    expect(lineOf(row("1", { last: "x".repeat(120) })).endsWith("…")).toBe(true);
    expect(stateOf({ paused: true, answered: true })).toBe("Messages paused");
    expect(stateOf({ paused: false, answered: true })).toBe("Answered");
    expect(threadActions({ answered: false, paused: false })).toEqual({ canMarkAnswered: true, pauseLabel: "Pause 7 days", pauseDays: 7 });
    expect(threadActions({ answered: true, paused: true })).toEqual({ canMarkAnswered: false, pauseLabel: "Resume", pauseDays: 0 });
    expect(whenText("2026-01-05T00:00:00Z", new Date("2026-06-01"))).toMatch(/·/);
  });
  const list: DoubtsList = {
    new: [{ ...row("1"), text: "Sir, what is a pointer? I did not follow the board." }],
    classes: [{ sectionId: "s", className: "BCA 1st sem · A", unread: 2, threads: [row("1"), row("2", { unread: false })] }],
  };
  it("counts and groups: New first with whole message, then classes with unread", () => {
    expect(unreadTotal(list)).toBe(2);
    expect(newCount(list)).toBe(1);
    const t = renderToStaticMarkup(<Inbox list={list} onOpen={() => {}} />).replace(/<[^>]+>/g, " ");
    expect(t.indexOf("Waiting for your answer")).toBeLessThan(t.indexOf("BCA 1st sem"));
    expect(t).toContain("I did not follow the board.");
    expect(t).toContain("2 unread");
  });
  it("viewing as a teacher shows counts and the private line only", () => {
    const v: DoubtsList = { new: [], classes: [], viewing: true, counts: { threads: 4, unread: 1, new: 2 } };
    const t = renderToStaticMarkup(<Counts list={v} />).replace(/<[^>]+>/g, " ");
    expect(t).toContain("4 conversations");
    expect(t).toContain("Doubts are private");
    expect(unreadTotal(v)).toBe(1);
  });
});
