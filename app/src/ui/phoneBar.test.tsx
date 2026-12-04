import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ScrollMemory, selectorFor } from "./scrollMemory";
import { BAR_KEYS as S_KEYS, MORE_TABS, barKeyOf as sKey, moreCount, moreTabs, onBarTap as sTap, slotTab } from "../features/studentApp/bar";
import { StudentBar, StudentMore } from "../features/studentApp/StudentBar";

const items = (html: string) => (html.match(/<button\b/g) ?? []).length;

describe("scroll memory", () => {
  it("names a scroller by its classes and ignores odd ones", () => {
    expect(selectorFor("tpage big")).toBe(".tpage.big");
    expect(selectorFor("")).toBeNull();
    expect(selectorFor("a:b")).toBeNull();
  });
  it("keeps a place per tab and drops it at the top", () => {
    const m = new ScrollMemory();
    m.record("a", ".x", 120); m.record("b", ".x", 40);
    expect(m.get("a")).toEqual([[".x", 120]]);
    m.record("a", ".x", 0);
    expect(m.get("a")).toEqual([]);
    expect(m.get("b")).toEqual([[".x", 40]]);
  });
});

describe("student phone bar", () => {
  const home = { todayClasses: [] } as never;
  it("has exactly five items", () => {
    expect(S_KEYS).toHaveLength(5);
    const html = renderToStaticMarkup(<StudentBar tab="home" slot="home" homework={2} requests={1} moreCount={0} onTap={() => {}} />);
    expect(items(html)).toBe(5);
    expect(html).toContain("Timetable");
    expect(html).toContain("More");
  });
  it("shows More as current for a tab inside it, and counts on it", () => {
    for (const t of MORE_TABS) expect(sKey(t)).toBe("more");
    const html = renderToStaticMarkup(<StudentBar tab="doubts" slot="home" homework={0} requests={0} moreCount={3} onTap={() => {}} />);
    expect(html).toMatch(/aria-current="page"[^>]*aria-haspopup="dialog"/);
    expect(html).toContain(">3<");
  });
  it("taps: More opens, the open tab goes to top, others go", () => {
    expect(sTap("more", "home", "home")).toEqual({ kind: "more" });
    expect(sTap("week", "week", "home")).toEqual({ kind: "top" });
    expect(sTap("slot", "now", "home")).toEqual({ kind: "top" });
    expect(sTap("slot", "week", "now")).toEqual({ kind: "go", tab: "now" });
  });
  it("first slot follows the clock rule", () => {
    expect(slotTab(null, "10:00")).toBe("home");
    expect(slotTab(home, "10:00")).toBe("home");
    expect(moreCount(-2)).toBe(0);
  });
  it("More sheet lists its four places", () => {
    const html = renderToStaticMarkup(<StudentMore open={false} tab="material" doubtsUnread={1} onClose={() => {}} onPick={() => {}} />);
    for (const w of ["Material", "Notices", "Doubts", "Settings"]) expect(html).toContain(w);
    expect(html).not.toContain(">Home<");
  });
  it("during class hours Home is still reachable from More, with what the office asked counted there", () => {
    expect(moreTabs("now")).toEqual(["home", ...MORE_TABS]);
    expect(moreTabs("home")).toEqual(MORE_TABS);
    const html = renderToStaticMarkup(<StudentMore open slot="now" requests={2} tab="now" doubtsUnread={0} onClose={() => {}} onPick={() => {}} />);
    expect(html).toContain("Home");
    expect(html).toContain(">2<");
    expect(moreCount(1, 2, "now")).toBe(3);
    expect(moreCount(1, 2, "home")).toBe(1);
    // On Home while the slot shows Now: More is the current item, and Now takes you to Now.
    expect(sKey("home", "now")).toBe("more");
    expect(sTap("slot", "home", "now")).toEqual({ kind: "go", tab: "now" });
    expect(sKey("home", "home")).toBe("slot");
  });
});

// The teacher app has no bottom bar: one floating menu button, in the same corner at every width.
describe("teacher menu", () => {
  const app = (import.meta.glob("../features/teacherApp/TeacherApp.tsx", { query: "?raw", import: "default", eager: true }) as Record<string, string>)["../features/teacherApp/TeacherApp.tsx"];
  it("draws the floating menu at every width", () => {
    expect(app).toContain('<nav className="drop" aria-label="Main">');
    expect(app).not.toMatch(/narrow\s*&&\s*<nav/);
    expect(app).toContain("useBackClose(menu,");
  });
});

// The bottom bar once shared its class with the Today progress strip, whose later CSS
// squashed the bar to 6px: each bar's class must belong to the bar alone.
describe("bar class names", () => {
  const files = import.meta.glob(["../features/studentApp/*.tsx", "../features/teacherApp/*.tsx"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
  const uses = (cls: string) => Object.values(files).reduce((n, src) => n + (src.match(new RegExp(`className="${cls}"`, "g"))?.length ?? 0), 0);
  it("the student bar's class is used by the bar only", () => {
    expect(renderToStaticMarkup(<StudentBar tab="home" slot="home" homework={0} requests={0} moreCount={0} onTap={() => {}} />)).toContain('class="s-tabbar"');
    expect(uses("s-tabbar")).toBe(1);
  });
  it("the teacher app has no bottom bar left", () => {
    expect(uses("t-bar")).toBe(0);
  });
});
