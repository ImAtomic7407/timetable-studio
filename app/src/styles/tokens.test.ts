import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");

function block(selector: string): Record<string, string> {
  const at = css.indexOf(selector + "{");
  if (at < 0) throw new Error(`no block ${selector}`);
  const body = css.slice(at + selector.length + 1, css.indexOf("}", at));
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}

function lum(hex: string): number {
  const h = hex.replace("#", "");
  const c = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
export function contrast(a: string, b: string): number {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

const themes = { light: block(":root"), dark: block(':root[data-theme="dark"]') };
const TEXT = ["ink", "ink-2", "mute", "brand-text", "accent-text", "danger", "ok", "warn", "info", "special"];

describe.each(Object.entries(themes))("%s colours", (_name, t) => {
  it("sets every colour in both themes", () => {
    expect(Object.keys(themes.dark).sort()).toEqual(Object.keys(themes.light).sort());
  });
  it.each(TEXT)("%s reads at 4.5:1 on the card ground", (k) => {
    expect(contrast(t[k], t.surface)).toBeGreaterThanOrEqual(4.5);
  });
  it.each(["ink", "mute", "brand-text"])("%s reads at 4.5:1 on the page ground", (k) => {
    expect(contrast(t[k], t.bg)).toBeGreaterThanOrEqual(4.5);
  });
  it.each(["ink", "brand-text"])("%s reads at 4.5:1 on the selected tint", (k) => {
    expect(contrast(t[k], t["brand-soft"])).toBeGreaterThanOrEqual(4.5);
  });
  it("words on the blue and on the gold read at 4.5:1", () => {
    expect(contrast(t["on-brand"], t.brand)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t["on-accent"], t.accent)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t["accent-text"], t["accent-soft"])).toBeGreaterThanOrEqual(4.5);
  });
  it.each(["danger", "warn", "ok", "info"])("%s reads on its own tint", (k) => {
    expect(contrast(t[k], t[`${k}-bg`])).toBeGreaterThanOrEqual(4.5);
  });
  it("control edges show at 3:1", () => {
    expect(contrast(t["line-3"], t.surface)).toBeGreaterThanOrEqual(3);
  });
  it("the focus ring is a crest colour (never the old blue) and shows at 3:1", () => {
    expect([t.brand, t["brand-text"]]).toContain(t.focus);
    expect(contrast(t.focus, t.surface)).toBeGreaterThanOrEqual(3);
    expect(contrast(t.focus, t.bg)).toBeGreaterThanOrEqual(3);
  });
});
