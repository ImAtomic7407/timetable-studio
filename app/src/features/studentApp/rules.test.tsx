import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { openingTab, nowCard, teacherRefFor } from "./portal";
import { answerProblem, askBy, inputKind, mustAnswerQueue, sortRequests } from "./requests";
import { MustAnswer } from "./MustAnswer";
import { composerState, doubtRows, threadLabel, unreadDoubts, doubtText, MAX_DOUBT } from "./doubts";
import { DoubtsPrivate } from "./StudentDoubts";
import type { DoubtThread, FieldRequest, StudentHome } from "./studentApi";

const cl = (start: string, end: string) => ({ start, end }) as StudentHome["todayClasses"][number];
const day = { todayClasses: [cl("09:00", "09:50"), cl("13:10", "14:00")] };

describe("openingTab", () => {
  it("opens Now from 30 minutes before the first class until the last ends, else Home", () => {
    expect(openingTab(day, "08:29")).toBe("home");
    expect(openingTab(day, "08:30")).toBe("now");
    expect(openingTab(day, "11:00")).toBe("now");
    expect(openingTab(day, "13:59")).toBe("now");
    expect(openingTab(day, "14:00")).toBe("home");
    expect(openingTab({ todayClasses: [] }, "10:00")).toBe("home");
  });
});

describe("teacherRefFor", () => {
  const ts = [{ ref: "a", name: "Ms. Sara" }];
  it("matches by name and ignores cover wording", () => {
    expect(teacherRefFor("ms. sara", ts)).toBe("a");
    expect(teacherRefFor("Mr. X (for Ms. Sara)", ts)).toBeNull();
    expect(teacherRefFor("Ms. Sara (for Ms. Sara)", ts)).toBe("a");
    expect(teacherRefFor(null, ts)).toBeNull();
  });
});

describe("nowCard", () => {
  it("has no class state before the day starts", () => {
    const c = nowCard({ todayClasses: [], grid: { lunchAfter: 4, periods: [] } }, "08:00");
    expect(c.title).toBeNull();
  });
});

const req = (kind: FieldRequest["field"]["kind"], over: Partial<FieldRequest> = {}, rules: Record<string, unknown> | null = null): FieldRequest => ({
  id: "r1", note: "", until: null, answered: false, value: null,
  field: { label: "Thing", kind, rules, options: [{ id: "o1", label: "Yes sir" }] }, ...over,
});
describe("request input rules", () => {
  it("picks the input from the kind", () => {
    expect(inputKind(req("CHOICE"))).toBe("choice");
    expect(inputKind(req("CHOICE", {}, { several: true }))).toBe("choices");
    expect(inputKind(req("TEXT", {}, { lines: "several" }))).toBe("lines");
    expect(inputKind(req("MEMBERSHIP"))).toBe("none");
  });
  it("refuses blank, and fields it cannot take", () => {
    expect(answerProblem(req("TEXT"), "  ")).toBe("Please fill in Thing");
    expect(answerProblem(req("MEMBERSHIP"), "x")).toMatch(/cannot be answered here/);
    expect(answerProblem(req("TEXT"), "hello")).toBeNull();
  });
  it("sorts open requests by nearest last day and words the date", () => {
    const l = [req("TEXT", { id: "a" }), req("TEXT", { id: "b", until: "2026-11-21" }), req("TEXT", { id: "c", answered: true })];
    expect(sortRequests(l).map((r) => r.id)).toEqual(["b", "a"]);
    expect(askBy("2026-11-21")).toMatch(/^Answer by Sat 21 Nov/);
    expect(askBy(null)).toBe("");
  });
});

const th = (id: string, ref: string, lastAt: string, over: Partial<DoubtThread> = {}): DoubtThread => ({
  id, ref, teacherName: ref, subjects: [], last: "hi", lastAt, unread: false, canWrite: true, paused: false, ...over,
});
describe("doubts rules", () => {
  it("no longer your teacher wins over paused", () => {
    expect(composerState({ canWrite: false, paused: true })).toEqual({ open: false, why: "No longer your teacher" });
    expect(composerState({ canWrite: true, paused: true })).toEqual({ open: false, why: "Your teacher has paused messages" });
    expect(composerState({ canWrite: true, paused: false })).toEqual({ open: true });
    expect(threadLabel({ canWrite: true, paused: false })).toBeNull();
  });
  it("lists newest threads first and teachers without a thread by name", () => {
    const r = doubtRows({
      teachers: [{ ref: "z", name: "Zed", subjects: [] }, { ref: "a", name: "Amy", subjects: [] }, { ref: "t1", name: "Has", subjects: [] }],
      threads: [th("1", "t1", "2026-11-01T10:00:00Z"), th("2", "t2", "2026-11-02T10:00:00Z", { unread: true })],
    });
    expect(r.threads.map((t) => t.id)).toEqual(["2", "1"]);
    expect(r.fresh.map((t) => t.ref)).toEqual(["a", "z"]);
    expect(unreadDoubts({ threads: r.threads })).toBe(1);
    expect(unreadDoubts({ threads: [], counts: { threads: 3, unread: 2 } })).toBe(2);
  });
  it("limits the text sent", () => {
    expect(doubtText("  hi ")).toBe("hi");
    expect(doubtText("   ")).toBeNull();
    expect(doubtText("x".repeat(MAX_DOUBT + 1))).toBeNull();
  });
  it("viewing-as shows counts and the privacy line, never message text", () => {
    const html = renderToStaticMarkup(<DoubtsPrivate list={{ teachers: [], threads: [], viewing: true, counts: { threads: 3, unread: 2 } }} />);
    expect(html).toContain("Doubts are private");
    expect(html).toContain("3");
    expect(html).not.toMatch(/can miss/i);
  });
});

describe("must-answer requests", () => {
  const must = (id: string, over: Partial<FieldRequest> = {}) => req("TEXT", { id, mandatory: true, ...over });
  it("queues only open, unanswered, mandatory requests, oldest first", () => {
    const l = [must("c"), must("a"), req("TEXT", { id: "x" }), must("d", { answered: true }), must("b")];
    expect(mustAnswerQueue(l).map((r) => r.id)).toEqual(["a", "b", "c"]);
    expect(mustAnswerQueue([])).toEqual([]);
  });
  const api = { answerRequest: async () => ({}) } as never;
  const shown = (r: FieldRequest) => renderToStaticMarkup(<MustAnswer api={api} queue={[r]} today="2026-11-20" onAnswered={() => undefined} onSignOut={() => undefined} />);
  it("shows the question, one box of the right kind, Save and Sign out, and no tab bar", () => {
    const html = shown(req("DATE", { id: "d", mandatory: true, field: { label: "Date of birth", kind: "DATE", rules: null, options: [] } }));
    expect(html).toContain("Date of birth");
    expect(html.match(/<input/g)).toHaveLength(1);
    expect(html).toContain('type="date"');
    expect(html).toContain("Save");
    expect(html).toContain("Sign out");
    expect(html).not.toMatch(/<nav|s-bar-tabs|aria-label="Main"/);
  });
  it("says how many are left", () => {
    const html = renderToStaticMarkup(<MustAnswer api={api} queue={[must("a"), must("b")]} today="2026-11-20" onAnswered={() => undefined} onSignOut={() => undefined} />);
    expect(html).toContain("1 of 2");
  });
});
