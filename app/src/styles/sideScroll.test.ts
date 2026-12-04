// Phones draw no scrollbar, so a wide box that cannot scroll sideways leaves its
// right-hand controls out of reach (the editor's zoom sat cut off in the bottom bar),
// and one that can scroll but shows no hint looks finished. These rules keep both.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./app.css", import.meta.url), "utf8");

/** The declarations of the first rule whose selector is exactly `sel`. */
function rule(sel: string): string {
  const i = css.search(new RegExp(`(^|[}\\s])${sel.replace(/\./g, "\\.")}\\{`, "m"));
  expect(i, `${sel} rule`).toBeGreaterThanOrEqual(0);
  return css.slice(css.indexOf("{", i) + 1, css.indexOf("}", i));
}

describe("sideways scrolling in the office", () => {
  it("the editor's bottom bar scrolls sideways instead of cutting controls off", () => {
    const r = rule(".statusbar");
    expect(r).toMatch(/overflow-x:auto/);
    expect(r).not.toMatch(/(^|;|\s)overflow:hidden/);
  });

  it("wide boxes fade at the edge that has more to swipe to", () => {
    for (const box of [".table-wrap", ".gridwrap", ".tabs", ".statusbar", ".x-scroll"]) {
      expect(css).toMatch(new RegExp(`:is\\([^)]*\\${box}[,)]`));
    }
    expect(css).toMatch(/@property --xf-start/);
    expect(css).toMatch(/@property --xf-end/);
    expect(css).toMatch(/animation-timeline:scroll\(self inline\)/);
  });

  it("the fade is for screens only, never on paper", () => {
    const at = css.indexOf("--xf-size:32px");
    const before = css.slice(0, at);
    expect(before.lastIndexOf("@media screen{")).toBeGreaterThan(before.lastIndexOf("@media print"));
  });
});
