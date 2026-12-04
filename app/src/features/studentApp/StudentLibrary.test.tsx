import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { viewApi } from "./studentApi";
import { StudentLibraryView } from "./StudentLibrary";
import type { MyLibrary } from "../library/library";

afterEach(() => vi.unstubAllGlobals());

const mine = (over: Partial<MyLibrary> = {}): MyLibrary => ({
  month: { month: "2026-12", carried: 120, given: 600, owed: 720, done: 90, left: 630 },
  pace: { daysLeft: 21, perDay: 30 },
  days: [{ day: "2026-12-03", total: 90 }, { day: "2026-12-02", total: 0 }],
  ...over,
});

describe("the student's library hours on Home", () => {
  it("shows given, done, left, days left and the pace a day", () => {
    const html = renderToStaticMarkup(<StudentLibraryView mine={mine()} />);
    expect(html).toContain("Library hours");
    expect(html).toContain(">Given<");
    expect(html).toContain("12 h");
    expect(html).toContain("1 h 30 m");
    expect(html).toContain("10 h 30 m");
    expect(html).toContain("21 days left");
    expect(html).toContain("about 30 m a day");
    expect(html).toContain("2 h carried from last month");
    expect(html).toContain('role="img"');
    // Only days with time in them are listed.
    expect(html).toContain("Thu 3 Dec");
    expect(html).not.toContain("Wed 2 Dec");
  });

  it("says when the month is done, without a pace", () => {
    const html = renderToStaticMarkup(<StudentLibraryView mine={mine({
      month: { month: "2026-12", carried: 0, given: 120, owed: 120, done: 150, left: 0 },
      pace: { daysLeft: 21, perDay: 0 },
    })} />);
    expect(html).toContain("All done for December.");
    expect(html).not.toContain("a day");
  });

  it("shows nothing to a student with no library hours", () => {
    expect(renderToStaticMarkup(<StudentLibraryView mine={mine({ month: null })} />)).toBe("");
    expect(renderToStaticMarkup(<StudentLibraryView mine={null} />)).toBe("");
  });

  it("View as reads the student's own hours with the short sign-in, never another student's", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(mine()), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    await viewApi("tok").library();
    const [[url, init]] = fetch.mock.calls as unknown as [string, RequestInit][];
    expect(url).toMatch(/\/api\/student\/library$/);
    expect(init.headers).toEqual({ Authorization: "Bearer tok" });
  });
});
