import { describe, expect, it } from "vitest";
import { judge, LIMITS, Scan, type Frame, type Look } from "./faceScan";

const W = 640;
const H = 480;
const look = (over: Partial<Look> = {}): Look => ({ cx: W / 2, cy: H / 2, w: 200, h: 220, score: 0.95, turn: 0.5, ...over });
const frame = (...faces: Look[]): Frame => ({ width: W, height: H, faces });

describe("judge", () => {
  it("passes one clear face in the middle", () => {
    expect(judge(frame(look()))).toBe("fine");
  });
  it("names what is wrong, in order", () => {
    expect(judge(frame())).toBe("nobody");
    expect(judge(frame(look(), look()))).toBe("many");
    expect(judge(frame(look({ h: 60 })))).toBe("far");
    expect(judge(frame(look({ h: 420 })))).toBe("close");
    expect(judge(frame(look({ cx: 40 })))).toBe("off-centre");
    expect(judge(frame(look({ score: 0.5 })))).toBe("unclear");
  });
});

/** Drives a scan the way the screen does: ask, make a template, accept. */
function run(scan: Scan<number>, frames: [Look | null, number][]) {
  const hints: string[] = [];
  for (const [l, at] of frames) {
    const s = scan.step(frame(...(l ? [l] : [])), at);
    hints.push(s.hint);
    if (s.wantTemplate) scan.accept(hints.length, l!.score, at);
  }
  return hints;
}

describe("Scan", () => {
  it("waits for a face that faces the camera", () => {
    const s = new Scan<number>(4);
    const hints = run(s, [[null, 0], [look({ turn: 0.7 }), 100], [look(), 200]]);
    expect(hints).toEqual(["Look at the camera", "Look straight at the camera", "Hold still"]);
    expect(s.probes.length).toBe(1);
  });

  it("asks for a turn after the first templates, then more facing ones, then finishes", () => {
    const s = new Scan<number>(4);
    run(s, [[look(), 0], [look(), 400]]);
    expect(s.phase).toBe("turn");
    expect(s.probes.length).toBe(2);
    // facing the camera still: no template, keeps asking for the turn
    expect(s.step(frame(look()), 800).hint).toBe("Turn your head a little to one side");
    expect(s.step(frame(look()), 800).wantTemplate).toBe(false);
    // turned either way
    expect(s.step(frame(look({ turn: 0.5 + LIMITS.turned + 0.01 })), 900).phase).toBe("back");
    run(s, [[look(), 1300], [look(), 1700]]);
    expect(s.done).toBe(true);
    expect(s.probes.length).toBe(4);
    expect(s.quality).toBeCloseTo(0.95);
  });

  it("accepts a turn to the other side too", () => {
    const s = new Scan<number>(4);
    run(s, [[look(), 0], [look(), 400]]);
    expect(s.step(frame(look({ turn: 0.5 - LIMITS.turned - 0.01 })), 900).phase).toBe("back");
  });

  it("does not take templates closer together than the spacing", () => {
    const s = new Scan<number>(4);
    run(s, [[look(), 0], [look(), 100], [look(), 200]]);
    expect(s.probes.length).toBe(1);
  });

  it("gives up after the time limit", () => {
    const s = new Scan<number>(4);
    s.step(frame(look()), 0);
    const out = s.step(frame(look()), LIMITS.timeoutMs + 1);
    expect(out.phase).toBe("timeout");
    expect(out.wantTemplate).toBe(false);
  });

  it("makes no template for a problem frame, even a facing one", () => {
    const s = new Scan<number>(4);
    const out = s.step(frame(look({ h: 40 })), 0);
    expect(out.wantTemplate).toBe(false);
    expect(out.hint).toBe("Come a little closer");
  });
});
