// Teacher pages sit in one centred column (`.tpage-in`). A block inside it with
// its own wide cap (say 760px) and no centring hugs the left edge on a big
// screen and leaves the right side empty, while phones look fine because the
// cap never bites there. So only the page column may set a wide cap; blocks fill it.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const CSS = readFileSync(new URL("./teacherApp.css", import.meta.url), "utf8");

/** Selectors (other than the page column) that cap themselves at 600px or wider. */
export function wideCaps(src: string): string[] {
  const out: string[] = [];
  for (const m of src.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sel = m[1].trim();
    const cap = /(?:^|;)\s*max-width:\s*(\d+)px/.exec(m[2]);
    if (cap && Number(cap[1]) >= 600 && !/\.tpage-in$/.test(sel)) out.push(sel);
  }
  return out;
}

describe("teacher pages use the width they are given", () => {
  it("no block inside a page caps itself narrower than the page", () => {
    expect(wideCaps(CSS)).toEqual([]);
  });

  it("the page column is as wide as the student app's", () => {
    expect(CSS).toMatch(/\.tpage-in \{ max-width: 1180px; margin: 0 auto; \}/);
  });

  it("finds a left-hugging block", () => {
    expect(wideCaps(".a .b { display: grid; max-width: 760px; }")).toEqual([".a .b"]);
    expect(wideCaps(".a .bub { max-width: min(520px, 84%); }")).toEqual([]);
  });
});
