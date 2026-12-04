import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { letterFrames, LOOP_MS, orbFrames, PACE, ROUND_MS, PARTS, showFrames, type Geometry } from "./brandTimeline";
import { BrandLoop } from "./BrandLoop";

const g: Geometry = { mark: { x: 300, y: 260 }, disc: 270, seal: 178, dot: 30, rest: { x: 290, y: 330 }, fx: 200, wx: 380, em: 150 };
const all = [
  orbFrames(g),
  ...[0, 1, 2, 3, 4].map((i) => letterFrames(g, i)),
  ...Object.values(PARTS).map((p) => showFrames(p[0], p[1], 20, p[3])),
];

describe("sign-in brand loop", () => {
  it("keeps every timeline in order from the start of the round to its end", () => {
    for (const frames of all) {
      const at = frames.map((f) => f.offset);
      expect(at[0]).toBe(0);
      expect(at[at.length - 1]).toBe(1);
      at.forEach((o, n) => n && expect(o).toBeGreaterThanOrEqual(at[n - 1]));
    }
  });

  it("joins the round up: the travelling shape ends where it starts", () => {
    const orb = orbFrames(g);
    const { offset: _a, easing: _b, ...first } = orb[0];
    const { offset: _c, easing: _d, ...last } = orb[orb.length - 1];
    expect(last).toEqual(first);
  });

  it("gives each mark about the same time on screen", () => {
    const crest = PARTS.crest[1] - PARTS.crest[0];
    const tts = PARTS.sealName[1] - PARTS.sealLetter[0];
    // FiWpy: from its letters coming up to them sinking away.
    const fiwpy = 9880 - 6980;
    for (const t of [crest, tts, fiwpy]) expect(Math.abs(t - ROUND_MS / 3.5)).toBeLessThan(400);
  });

  it("plays at a calm pace: each mark stays about five seconds", () => {
    expect(LOOP_MS).toBe(18000);
    expect((PARTS.crest[1] - PARTS.crest[0]) * PACE).toBeGreaterThan(4500);
  });

  it("names all three for screen readers once, and hides the moving pictures", () => {
    const html = renderToStaticMarkup(createElement(BrandLoop));
    expect(html).toContain('class="sr-only">Demo University, Rivertown · Timetable Studio · FiWpy<');
    expect(html).toContain('class="si-stage" aria-hidden="true"');
    expect(html).toContain('alt=""');
  });
});
