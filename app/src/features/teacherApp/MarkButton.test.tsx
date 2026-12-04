import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MarkButton } from "./MarkButton";
import type { Meeting } from "./classAttendance";

const meeting = (over: Partial<Meeting> = {}) =>
  ({ date: "2026-11-23", startsAt: "09:00", endsAt: "10:00", sheet: null, ...over }) as Meeting;
const html = (now: string, m = meeting()) =>
  renderToStaticMarkup(<MarkButton meeting={m} now={new Date(`2026-11-23T${now}:00`)} onOpen={() => {}} />);

describe("MarkButton", () => {
  it("shows all day: switched off with the opening time before the class", () => {
    const out = html("08:00");
    expect(out).toContain("disabled");
    expect(out).toContain("Opens at 08:55");
  });
  it("opens five minutes before", () => {
    const out = html("08:55");
    expect(out).not.toContain("disabled");
    expect(out).toContain("Mark attendance");
  });
  it("still opens after scanning closes, to mark by hand", () => {
    const out = html("11:00");
    expect(out).not.toContain("disabled");
    expect(out).toContain("marks can still be set by hand");
  });
  it("is switched off while the teacher is not in, with the reason", () => {
    for (const [away, label] of [["not_in", "Not marked in"], ["on_leave", "On leave"], ["came_after", "In after class"]] as const) {
      const out = html("09:10", meeting({ away }));
      expect(out).toContain("disabled");
      expect(out).toContain(label);
      expect(out).not.toContain("Mark attendance</button>");
    }
  });
  it("a register already taken still opens to read, even on leave", () => {
    const out = html("09:30", meeting({ away: "on_leave", sheet: { present: 3, total: 4 } as Meeting["sheet"] }));
    expect(out).not.toContain("disabled");
    expect(out).toContain("3 of 4");
  });
  it("shows the count once taken", () => {
    const out = html("09:30", meeting({ sheet: { present: 30, total: 34 } as Meeting["sheet"] }));
    expect(out).toContain("Attendance · 30 of 34");
  });
});
