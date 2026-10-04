import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DeclineCard } from "./MessagesPage";
import { ANSWER_REASONS } from "./answerReasons";
import type { Message } from "../teacherApp/teacherApi";

const m: Message = {
  id: "d1", kind: "cover.declined", body: "I’m on exam duty then", from: "teacher", authorName: "Sara",
  coverId: "cv1", createdAt: "2026-09-24T09:00:00", read: false,
};
const card = (open: boolean) => renderToStaticMarkup(<DeclineCard m={m} name="Ms. Sara" open={open} busy={false} onAnswer={() => {}} />);

describe("the office answering a request to be let off", () => {
  it("shows the teacher's reason and the two answers, with nothing to type", () => {
    const h = card(true);
    expect(h).toContain("I’m on exam duty then");
    expect([...h.matchAll(/data-answer="(\w+)"/g)].map((x) => x[1])).toEqual(["let_off", "keep"]);
    expect(h).not.toContain("<input");
  });
  it("once answered, only says so", () => {
    const h = card(false);
    expect(h).toContain("Answered");
    expect(h).not.toContain("data-answer");
  });
  it("each answer has ready reasons", () => {
    expect(ANSWER_REASONS.let_off.length).toBeGreaterThan(0);
    expect(ANSWER_REASONS.keep.length).toBeGreaterThan(0);
  });
});
