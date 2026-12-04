import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ROUTE_TITLES } from "../shell/nav";

/**
 * The owner's rule (2026-11-23): no extra text. A page says what it is in its
 * title; an intro line under it is only for a fact the page cannot show
 * otherwise (today's date, which timetable, an error), and stays short.
 */
const MAX_LEDE_WORDS = 12;
const SRC = join(__dirname, "..");

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.tsx$/.test(n) && !/\.test\./.test(n) ? [p] : [];
  });

const words = (t: string) => t.split(/\s+/).filter((w) => /\w/.test(w)).length;

/**
 * How many words a reader sees in each `<p className="lede">`: the plain text
 * plus the longest string written inside {…} (one side of a choice shows at a
 * time); tags and other code are not words.
 */
function ledes(source: string): { text: string; count: number }[] {
  return [...source.matchAll(/<p className="lede">([\s\S]*?)<\/p>/g)].map((m) => {
    // Tags (and the strings in their attributes) first; then the strings left are ones the reader sees.
    const untagged = m[1].replace(/<[^>]+>/g, " ");
    const said = [...untagged.matchAll(/"([^"]*)"|`([^`]*)`/g)].map((q) => (q[1] ?? q[2]).replace(/\$\{[^}]*\}/g, "N"));
    let t = untagged.replace(/"[^"]*"|`[^`]*`/g, " ");
    let prev = "";
    while (prev !== t) { prev = t; t = t.replace(/\{[^{}]*\}/g, " "); }
    t = t.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    return { text: [t, ...said].join(" | "), count: words(t) + Math.max(0, ...said.map(words)) };
  });
}

describe("no extra words on the screens", () => {
  it("has no subtitle under any page title", () => {
    for (const meta of Object.values(ROUTE_TITLES)) expect(meta).not.toHaveProperty("sub");
  });
  it(`keeps every page intro to ${MAX_LEDE_WORDS} words or fewer`, () => {
    const long = files(SRC).flatMap((f) =>
      ledes(readFileSync(f, "utf8")).filter((l) => l.count > MAX_LEDE_WORDS).map((l) => `${f.slice(SRC.length + 1)}: ${l.text}`));
    expect(long).toEqual([]);
  });
  it("does not end a list with a line saying it ended", () => {
    expect(readFileSync(join(SRC, "features/admin/PagedEnd.tsx"), "utf8")).not.toContain("That is everything");
  });
});
