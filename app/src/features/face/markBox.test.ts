import { describe, expect, it } from "vitest";
import type { Frame, Look } from "./faceScan";
import { BOX_TEXT, DESK, DeskLook, boxInPicture, judgeBox } from "./markBox";

const W = 1280;
const H = 720;
const box = boxInPicture(W, H);
const mid = { cx: (box.left + box.right) / 2, cy: (box.top + box.bottom) / 2 };
const boxH = box.bottom - box.top;
const look = (over: Partial<Look> = {}): Look => ({ ...mid, w: 0.55 * boxH, h: 0.6 * boxH, score: 0.95, turn: 0.5, ...over });
const frame = (...faces: Look[]): Frame => ({ width: W, height: H, faces });

describe("the box in the picture", () => {
  it("follows the crop: a wide picture loses its sides, a tall one its top and bottom", () => {
    // 1280×720 shown in 4:3 keeps the middle 960 pixels.
    expect(box.left).toBeCloseTo(160 + 0.24 * 960);
    expect(box.top).toBeCloseTo(0.18 * 720);
    const tall = boxInPicture(480, 640);
    expect(tall.left).toBeCloseTo(0.24 * 480);
    expect(tall.top).toBeCloseTo((640 - 360) / 2 + 0.18 * 360);
  });
});

describe("judging the face in the box", () => {
  it("passes one clear face looking into the box", () => {
    expect(judgeBox(frame(look()), box)).toBe("fine");
  });

  it("ignores faces outside the box and faint false faces", () => {
    expect(judgeBox(frame(look({ cx: 40 })), box)).toBe("empty");
    expect(judgeBox(frame(look({ score: 0.3 })), box)).toBe("empty");
    expect(judgeBox(frame(look(), look({ cx: 40 })), box)).toBe("fine");
  });

  it("names what is wrong", () => {
    expect(judgeBox(frame(), box)).toBe("empty");
    expect(judgeBox(frame(look(), look({ cx: mid.cx + 60 })), box)).toBe("many");
    expect(judgeBox(frame(look({ h: 0.2 * boxH })), box)).toBe("far");
    expect(judgeBox(frame(look({ h: 1.3 * boxH })), box)).toBe("close");
    expect(judgeBox(frame(look({ score: 0.7 })), box)).toBe("unclear");
    expect(judgeBox(frame(look({ turn: 0.7 })), box)).toBe("turned");
  });
});

describe("the desk", () => {
  /** Run frames until the desk wants to send; returns the time it did. */
  function readFace(desk: DeskLook<number>, start: number, f = frame(look())) {
    let t = start;
    for (let i = 0; i < 40; i++, t += 100) {
      const s = desk.step(f, t);
      if (s.wantRead && desk.accept(1, t)) return t;
    }
    throw new Error("never sent");
  }

  it("waits for a still face, then takes two reads a little apart", () => {
    const desk = new DeskLook<number>();
    expect(desk.step(frame(), 0)).toEqual({ hint: BOX_TEXT.empty, wantRead: false });
    expect(desk.step(frame(look()), 100).wantRead).toBe(false); // first sight
    expect(desk.step(frame(look()), 200).wantRead).toBe(true);
    expect(desk.accept(1, 200)).toBe(false);
    expect(desk.step(frame(look()), 300).wantRead).toBe(false); // too soon
    expect(desk.step(frame(look()), 500).wantRead).toBe(true);
    expect(desk.accept(2, 500)).toBe(true);
    expect(desk.reads).toEqual([1, 2]);
    // Nothing more while the answer is on its way.
    expect(desk.step(frame(look()), 600).wantRead).toBe(false);
  });

  it("starts again when the face moves or leaves", () => {
    const desk = new DeskLook<number>();
    desk.step(frame(look()), 0);
    desk.step(frame(look()), 100);
    desk.accept(1, 100);
    expect(desk.step(frame(look({ cx: mid.cx + 0.2 * (box.right - box.left) })), 500).wantRead).toBe(false);
    expect(desk.reads).toEqual([]);
  });

  it("marks a person once: after an answer it waits until the box is empty", () => {
    const desk = new DeskLook<number>();
    const t = readFace(desk, 0);
    desk.answered(true, t);
    // Still standing there long after: nothing more is read.
    for (let x = t; x < t + 10_000; x += 100) expect(desk.step(frame(look()), x).wantRead).toBe(false);
    // They step away; the next person is read.
    let x = t + 10_000;
    for (; x < t + 10_000 + DESK.clearMs + 200; x += 100) desk.step(frame(), x);
    expect(readFace(desk, x)).toBeGreaterThan(x);
  });

  it("lets a refused person try again, and asks for the card after three tries", () => {
    const desk = new DeskLook<number>();
    let t = 0;
    for (let i = 0; i < DESK.maxFails; i++) {
      t = readFace(desk, t + DESK.retryMs + 100);
      desk.answered(false, t);
    }
    expect(desk.gaveUp).toBe(true);
    const s = desk.step(frame(look()), t + 5000);
    expect(s).toEqual({ hint: "Not recognised. Show your card.", wantRead: false });
    // Once the box empties, the next person starts with a clean slate.
    let x = t + 5000;
    for (; x < t + 5000 + DESK.restMs + DESK.clearMs + 200; x += 100) desk.step(frame(), x);
    expect(desk.gaveUp).toBe(false);
  });
});
