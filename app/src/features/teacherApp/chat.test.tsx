import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DECLINE_REASONS, chatRows, coverState, needsRead, scrollPlan } from "./chat";
import { Bubble, CoverCard } from "./TeacherMessages";
import { MIN_DECLINE_NOTE, type Message, type MyCover } from "./teacherApi";

const NOW = new Date("2026-09-24T10:00:00");
const msg = (id: string, from: Message["from"], over: Partial<Message> = {}): Message => ({
  id, kind: "text", body: id, from, authorName: from === "office" ? "Registrar" : "Rohan",
  coverId: null, createdAt: "2026-09-24T09:00:00", read: false, ...over,
});
const cover = (over: Partial<MyCover> = {}): MyCover => ({
  id: "cv1", date: "2026-09-28", period: 1, start: "09:00", end: "09:50", sectionId: "bca1a",
  sectionName: "BCA 1st sem · A", subjectName: "Programming in C", roomName: "Room 101",
  absentName: "Ms. Sara", started: false, accepted: null, declined: null, ...over,
});
const buttons = (html: string) => [...html.matchAll(/data-action="(\w+)"/g)].map((m) => m[1]);

describe("the chat with the office", () => {
  const thread = [
    msg("q", "teacher", { body: "Can I swap Friday?" }),
    msg("a", "office", { body: "Yes, done." }),
    msg("give", "office", { kind: "notice", coverId: "cv1", body: "Please cover BCA 1st sem · A, period 1…" }),
    msg("leave", "office", { kind: "notice", body: "Your leave on 30 Sept is approved." }),
    msg("gone", "office", { kind: "notice", coverId: "cv1", body: "You no longer need to cover…", createdAt: "2026-09-24T09:30:00" }),
  ];
  const rows = chatRows(thread, [cover()], NOW);
  const msgs = rows.flatMap((r) => (r.type === "msg" ? [r] : []));

  it("puts the teacher's lines on the right and the office's on the left", () => {
    expect(msgs.map((r) => [r.key, r.side])).toEqual([["q", "me"], ["a", "them"], ["give", "them"], ["leave", "them"], ["gone", "them"]]);
    expect(rows[0]).toMatchObject({ type: "day", label: "Today" });
  });

  it("hangs a cover's buttons under the office note that gave it, and nowhere else", () => {
    expect(msgs.filter((r) => r.cover).map((r) => r.key)).toEqual(["give"]);
  });

  it("still shows a cover that has no note in the chat", () => {
    const extra = chatRows([], [cover({ id: "old" })], NOW);
    expect(extra.map((r) => r.type)).toEqual(["day", "cover"]);
  });

  it("renders sides the screen can tell apart", () => {
    const me = renderToStaticMarkup(<Bubble side="me" m={thread[0]}>x</Bubble>);
    const them = renderToStaticMarkup(<Bubble side="them" m={thread[2]} coverId="cv1">x</Bubble>);
    expect(me).toContain('class="bub me');
    expect(them).toMatch(/class="bub them note/);
    expect(them).toContain("Registrar");
    expect(them).toContain(">Cover<");
  });
});

describe("a cover's buttons", () => {
  const html = (c: MyCover) => renderToStaticMarkup(<CoverCard cover={c} onAction={async () => {}} onDecline={async () => {}} />);

  it("a new cover: take it, reply, can't take it, see it on my week", () => {
    const h = html(cover());
    expect(buttons(h)).toEqual(["accept", "reply", "decline", "week"]);
    expect(h).toContain("I’ll take it");
    expect(h).toContain("Mon, 28 Sept · P1 · 09:00–09:50");
  });

  it("once taken, only turning it down stays", () => {
    expect(buttons(html(cover({ accepted: "2026-09-24T09:10:00Z" })))).toEqual(["reply", "decline", "week"]);
  });

  it("while the office decides, the reason shows and taking it after all is the undo", () => {
    const h = html(cover({ declined: { note: "Exam duty in Lab 3", at: "2026-09-24T09:10:00Z", answer: null } }));
    expect(buttons(h)).toEqual(["accept", "reply", "week"]);
    expect(h).toContain("Exam duty in Lab 3");
  });

  it("the office said keep it, or the class has begun", () => {
    expect(coverState(cover({ declined: { note: "x", at: "", answer: "keep" } })).actions).toEqual(["reply", "week"]);
    expect(coverState(cover({ started: true })).actions).toEqual(["week"]);
  });

  it("Can't take it sits next to See in My week", () => {
    expect(buttons(html(cover())).slice(-2)).toEqual(["decline", "week"]);
  });

  it("opened from Can't take it: reasons to tap, nothing to type first", () => {
    const h = renderToStaticMarkup(<CoverCard cover={cover()} opening onAction={async () => {}} onDecline={async () => {}} />);
    expect(h).toContain("Why can’t you take it?");
    expect(h.match(/data-reason/g)).toHaveLength(DECLINE_REASONS.length);
    for (const r of DECLINE_REASONS) expect(h).toContain(r.replace("’", "’"));
    expect(h).toContain("Write my own");
    expect(h).not.toContain("<textarea");
    expect(buttons(h)).toEqual([]);
  });

  it("every ready reason is long enough for the server", () => {
    for (const r of DECLINE_REASONS) expect(r.length).toBeGreaterThanOrEqual(MIN_DECLINE_NOTE);
  });
});

describe("scrolling the chat", () => {
  const at = (placed: string | null, over: Partial<Parameters<typeof scrollPlan>[1]> = {}) =>
    scrollPlan(placed, { target: null, lastId: "m9", lastMine: false, nearBottom: false, found: false, ...over });

  it("marks read only when the office has an unread line, so reloads don't loop", () => {
    expect(needsRead([msg("a", "office", { read: true }), msg("b", "teacher")])).toBe(false);
    expect(needsRead([msg("a", "office")])).toBe(true);
  });
  it("opens at the newest line", () => expect(at(null).to).toBe("bottom"));
  it("a reload with nothing new leaves the teacher where they scrolled", () => expect(at("last:m9").to).toBe("stay"));
  it("a new office line while reading older ones doesn't pull them down", () => expect(at("last:m8").to).toBe("stay"));
  it("their own new line, or one arriving while at the bottom, does", () => {
    expect(at("last:m8", { lastMine: true }).to).toBe("bottom");
    expect(at("last:m8", { nearBottom: true }).to).toBe("bottom");
  });
  it("opened for a cover: goes to its note once, then stays put", () => {
    const first = at("last:m9", { target: "cv1", found: true });
    expect(first.to).toBe("cover");
    expect(at(first.placed, { target: "cv1", found: true }).to).toBe("stay");
    expect(at(first.placed).to).toBe("stay");
  });
});
