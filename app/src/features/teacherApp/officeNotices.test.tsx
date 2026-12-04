import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { opensNotice, type OfficeNotice } from "./officeNotices";
import { ForYou, NoticeBody } from "./OfficeNoticeSheet";

const n = (over: Partial<OfficeNotice> = {}): OfficeNotice => ({
  id: "n1", title: "Staff meeting at 3", body: "Room 4.\nBring the registers.", until: "2026-09-25", authorName: "Registrar",
  createdAt: "2026-09-21T03:30:00Z", ...over,
});
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();

describe("a notice sent to a teacher by name", () => {
  it("opens from its notification only when it says which notice", () => {
    expect(opensNotice({ link: "notice", subjectId: "n1" })).toBe(true);
    expect(opensNotice({ link: "notice", subjectId: null })).toBe(false);
    expect(opensNotice({ link: "messages", subjectId: "n1" })).toBe(false);
    expect(opensNotice({ link: null })).toBe(false);
  });

  it("shows who sent it, when, the whole text and its last day", () => {
    const t = text(renderToStaticMarkup(<NoticeBody notice={n()} />));
    expect(t).toContain("From Registrar");
    expect(t).toContain("Room 4. Bring the registers.");
    expect(t).toMatch(/Up until Fri,? 25 Sept?/);
    expect(text(renderToStaticMarkup(<NoticeBody notice={n({ until: null, body: "" })} />))).not.toContain("Up until");
  });

  it("lists notices for the teacher as buttons, and nothing when there are none", () => {
    const html = renderToStaticMarkup(<ForYou notices={[n(), n({ id: "n2", title: "Fees list" })]} onOpen={() => {}} />);
    expect([...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) => text(m[1]))).toEqual([
      expect.stringContaining("Staff meeting at 3"), expect.stringContaining("Fees list"),
    ]);
    expect(html).toContain("Notices for you");
    expect(renderToStaticMarkup(<ForYou notices={[]} onOpen={() => {}} />)).toBe("");
  });
});
