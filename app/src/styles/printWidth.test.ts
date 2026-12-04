// A printed A4 page is about 720 CSS pixels wide, so a plain (max-width:900px)
// rule also fires on paper: office lists printed as phone cards with their column
// headings hidden. Every narrow-screen rule is therefore written for the screen only.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = new URL("..", import.meta.url).pathname;

function cssFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) cssFiles(p, out);
    else if (name.endsWith(".css")) out.push(p);
  }
  return out;
}

/** Line numbers of narrow-screen media rules that would also apply on paper. */
export function paperLeaks(src: string): number[] {
  const out: number[] = [];
  src.split("\n").forEach((line, i) => {
    for (const m of line.matchAll(/@media([^{]*)\{/g)) {
      const q = m[1];
      if (/max-width/.test(q) && !/\bscreen\b/.test(q)) out.push(i + 1);
    }
  });
  return out;
}

describe("narrow-screen rules stay off paper", () => {
  it("flags a bare max-width rule and passes one written for the screen", () => {
    expect(paperLeaks("@media (max-width:900px){.a{display:block}}")).toEqual([1]);
    expect(paperLeaks("@media screen and (max-width:900px){.a{display:block}}")).toEqual([]);
    expect(paperLeaks("@media print{.a{display:none}}\n@media (min-width:900px){.b{x:y}}")).toEqual([]);
  });

  it("no style sheet applies a phone layout to a printed page", () => {
    const leaks = cssFiles(SRC).flatMap((f) => paperLeaks(readFileSync(f, "utf8")).map((n) => `${relative(SRC, f)}:${n}`));
    expect(leaks).toEqual([]);
  });
});
