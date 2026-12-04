// Checkboxes and radios are drawn by one shared rule in app.css, from tokens, so the browser's
// default blue never shows and both themes follow. This pins that rule and stops page-by-page patches.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = new URL("..", import.meta.url).pathname;
const css = readFileSync(join(SRC, "styles/app.css"), "utf8");
const START = 'input[type="checkbox"]:not(.sw),input[type="radio"]{';

function block(selectorStart: string): string {
  const i = css.indexOf(selectorStart);
  expect(i, `${selectorStart} missing`).toBeGreaterThan(-1);
  return css.slice(css.indexOf("{", i) + 1, css.indexOf("}", i));
}

function cssFiles(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) cssFiles(p, out);
    else if (n.endsWith(".css")) out.push(p);
  }
  return out;
}

describe("shared checkbox and radio rule", () => {
  it("replaces the native look and keeps a 24px hit area", () => {
    const base = block(START);
    expect(base).toMatch(/appearance:none/);
    expect(base).toMatch(/width:24px;height:24px/);
  });

  it("takes every colour from tokens", () => {
    const from = css.indexOf(START);
    const rules = css.slice(from, css.indexOf("@media (prefers-reduced-motion:reduce)", from));
    expect(rules).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
    expect(rules).toMatch(/accent-color:var\(--brand\)/);
    expect(block('input[type="checkbox"]:not(.sw):checked::before')).toMatch(/background:var\(--brand\)/);
    expect(block('input[type="checkbox"]:not(.sw)::after')).toMatch(/background:var\(--on-brand\)/);
  });

  it("shows keyboard focus and a readable disabled state", () => {
    expect(block('input[type="checkbox"]:not(.sw):focus-visible')).toMatch(/outline:2px solid var\(--focus\)/);
    expect(block('input[type="checkbox"]:not(.sw):disabled')).toMatch(/opacity:\.[5-9]/);
  });

  it("is not undone by a page rule that resizes or recolours the box", () => {
    const re = /([^{}]*(?:\.check input|\.s-check input|\.perm-box|type=checkbox\]|type="checkbox"\])[^{}]*)\{([^}]*)\}/g;
    for (const f of cssFiles(SRC)) {
      const name = relative(SRC, f);
      if (name.includes("teacherApp")) continue; // its own switch (.sw) is tracked separately
      for (const m of readFileSync(f, "utf8").matchAll(re)) {
        if (/:not\(\[type=?"?(checkbox|radio)/.test(m[1]) || m[1].includes(":not(.sw)") || m[1].includes('[role="switch"]')) continue;
        expect(m[2], `${name}: ${m[1].trim()}`).not.toMatch(/accent-color|(?:^|;)\s*(?:width|height)\s*:/);
      }
    }
  });

  it("is not shrunk back to the browser's small blue box on the teacher's material form", () => {
    const t = readFileSync(join(SRC, "features/teacherApp/teacherApp.css"), "utf8");
    const rule = t.match(/\.tapp \.mat-class input\s*\{([^}]*)\}/);
    if (rule) expect(rule[1]).not.toMatch(/accent-color|(?:^|;)\s*(?:width|height)\s*:/);
  });
});
