// Every colour comes from tokens.css, so light and dark can never drift apart.
// This lists any hex colour written anywhere else in src/.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = new URL("..", import.meta.url).pathname;
const ALLOWED_FILES = [
  "styles/tokens.css",
  "features/auth/brandTimeline.ts", // sign-in brand art: fixed crest colours
  "features/students/photo.ts", // canvas ground behind a saved photo (a picture, not the page)
];
const ALLOWED_DIRS = ["features/cards/"]; // printed QR cards are drawn on a fixed white card
const ALLOWED_BLOCKS = [/@media\s+print/, /\.si-brand/];

const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-zA-Z_-])|\b(?:rgba?|hsla?)\(/g;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(css|tsx?)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

/** CSS: hex inside a declaration, unless a surrounding block is allowed. */
export function cssHits(src: string): number[] {
  const hits: number[] = [];
  const stack: string[] = [];
  let line = 1, start = 0;
  const clean = src.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === "{") { stack.push(clean.slice(start, i)); start = i + 1; }
    else if (ch === ";" || ch === "}") {
      const decl = clean.slice(start, i);
      check(decl, line - (decl.match(/\n/g)?.length ?? 0));
      if (ch === "}") stack.pop();
      start = i + 1;
    }
    if (ch === "\n") line++;
  }
  function check(decl: string, atLine: number) {
    const colon = decl.indexOf(":");
    if (colon < 0) return;
    if (stack.some((h) => ALLOWED_BLOCKS.some((r) => r.test(h)))) return;
    const value = decl.slice(colon);
    HEX.lastIndex = 0;
    if (!HEX.test(value)) return;
    const before = decl.slice(0, colon).match(/\n/g)?.length ?? 0;
    const lead = decl.match(/^\s*/)?.[0].match(/\n/g)?.length ?? 0;
    hits.push(atLine + Math.max(before, lead));
  }
  return hits;
}

/** TS/TSX: a hex colour written as a string or style value. */
export function tsHits(src: string): number[] {
  const hits: number[] = [];
  src.split("\n").forEach((text, i) => {
    if (/^\s*(\/\/|\*)/.test(text)) return;
    if (/["'`(:,\s]#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-zA-Z_-])|["'`:\s](?:rgba?|hsla?)\(/.test(text)) hits.push(i + 1);
  });
  return hits;
}

describe("colours come only from tokens.css", () => {
  it("finds a hex outside an allowed block and skips print and brand art", () => {
    expect(cssHits(".a{color:#fff}\n@media print{.b{color:#000}}\n.si-brand{fill:#f2c94c}")).toEqual([1]);
    expect(cssHits("#root{color:var(--ink)}")).toEqual([]);
    expect(tsHits('const a = "#0a0f1c";\nhref="#top"')).toEqual([1]);
  });

  it("no hard-coded hex colours in src", () => {
    const found: string[] = [];
    for (const file of walk(SRC)) {
      const rel = relative(SRC, file);
      if (ALLOWED_FILES.includes(rel) || ALLOWED_DIRS.some((d) => rel.startsWith(d))) continue;
      const src = readFileSync(file, "utf8");
      const lines = file.endsWith(".css") ? cssHits(src) : tsHits(src);
      for (const l of lines) found.push(`${rel}:${l}`);
    }
    expect(found).toEqual([]);
  });
});
