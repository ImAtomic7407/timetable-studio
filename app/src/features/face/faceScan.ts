/**
 * The rules of one face scan, with no camera and no model in them so they can be
 * tested alone. The screen feeds in what the detector saw each frame; this says
 * what to tell the person and when a face template is worth making (making one
 * costs about half a second, so it is done only for a clear, facing frame).
 *
 * A scan collects several templates: some facing the camera, then a small turn of
 * the head to one side and back, then more facing the camera. The turn is what
 * tells a moving person from a still photo held up to the camera. It does not
 * stop a recorded video; the server's device key and sign-in limits do the rest.
 */

/** What the detector saw in the biggest face, in the camera picture's own pixels. */
export type Look = {
  /** Box centre and size. */
  cx: number;
  cy: number;
  w: number;
  h: number;
  /** Detector confidence, 0 to 1. */
  score: number;
  /** Where the nose sits between the eyes: 0.5 faces the camera (`headTurn`). */
  turn: number;
};

export type Frame = { width: number; height: number; faces: Look[] };

export type Problem = "fine" | "nobody" | "many" | "far" | "close" | "off-centre" | "unclear";

/** Plain words for each problem, shown one at a time. */
export const PROBLEM_TEXT: Record<Problem, string> = {
  fine: "Hold still",
  nobody: "Look at the camera",
  many: "Only one face, please",
  far: "Come a little closer",
  close: "Move back a little",
  "off-centre": "Move to the middle",
  unclear: "A bit more light on your face",
};

export const LIMITS = {
  minScore: 0.8,
  /** Face height as a share of the picture height. */
  minHeight: 0.24,
  maxHeight: 0.8,
  /** How far the face centre may sit from the picture centre, as a share of width and height. */
  maxOffX: 0.25,
  maxOffY: 0.25,
  /** |turn − 0.5| at most this to count as facing the camera. */
  facing: 0.09,
  /** |turn − 0.5| at least this to count as turned. */
  turned: 0.15,
  /** At least this long between two templates. */
  spacingMs: 350,
  /** A scan that has not finished in this long is stopped. */
  timeoutMs: 30_000,
} as const;

export function judge(frame: Frame): Problem {
  if (frame.faces.length === 0) return "nobody";
  if (frame.faces.length > 1) return "many";
  const f = frame.faces[0];
  const share = f.h / frame.height;
  if (share < LIMITS.minHeight) return "far";
  if (share > LIMITS.maxHeight) return "close";
  if (Math.abs(f.cx / frame.width - 0.5) > LIMITS.maxOffX || Math.abs(f.cy / frame.height - 0.5) > LIMITS.maxOffY) return "off-centre";
  if (f.score < LIMITS.minScore) return "unclear";
  return "fine";
}

const isFacing = (turn: number) => Math.abs(turn - 0.5) <= LIMITS.facing;
const isTurned = (turn: number) => Math.abs(turn - 0.5) >= LIMITS.turned;

export type Phase = "front" | "turn" | "back" | "done" | "timeout";

export type Step = {
  phase: Phase;
  /** One calm line for the person. */
  hint: string;
  /** Make a face template from this frame now, then call `accept`. */
  wantTemplate: boolean;
  /** 0 to 1 */
  progress: number;
};

export class Scan<T = Float32Array> {
  readonly probes: T[] = [];
  private phaseNow: Phase = "front";
  private lastAt = -Infinity;
  private startedAt: number | null = null;
  private lastQuality: number[] = [];

  /** `need` templates in all (3 to 5 for the server); at least the first two before the turn. */
  constructor(private readonly need = 4) {}

  get phase(): Phase {
    return this.phaseNow;
  }

  get done(): boolean {
    return this.phaseNow === "done";
  }

  /** The mean detector confidence over the templates taken, for the server's quality note. */
  get quality(): number {
    return this.lastQuality.length ? this.lastQuality.reduce((a, b) => a + b, 0) / this.lastQuality.length : 0;
  }

  step(frame: Frame, now: number): Step {
    if (this.startedAt === null) this.startedAt = now;
    if (this.phaseNow !== "done" && this.phaseNow !== "timeout" && now - this.startedAt > LIMITS.timeoutMs) this.phaseNow = "timeout";
    const progress = Math.min(1, this.probes.length / this.need);

    if (this.phaseNow === "done") return { phase: "done", hint: "Got it", wantTemplate: false, progress: 1 };
    if (this.phaseNow === "timeout") return { phase: "timeout", hint: "That took too long", wantTemplate: false, progress };

    const problem = judge(frame);
    if (problem !== "fine") return { phase: this.phaseNow, hint: PROBLEM_TEXT[problem], wantTemplate: false, progress };
    const turn = frame.faces[0].turn;
    const spaced = now - this.lastAt >= LIMITS.spacingMs;

    if (this.phaseNow === "front") {
      if (!isFacing(turn)) return { phase: "front", hint: "Look straight at the camera", wantTemplate: false, progress };
      return { phase: "front", hint: "Hold still", wantTemplate: spaced, progress };
    }
    if (this.phaseNow === "turn") {
      if (isTurned(turn)) {
        this.phaseNow = "back";
        return { phase: "back", hint: "Now look back at the camera", wantTemplate: false, progress };
      }
      return { phase: "turn", hint: "Turn your head a little to one side", wantTemplate: false, progress };
    }
    // back
    if (!isFacing(turn)) return { phase: "back", hint: "Now look back at the camera", wantTemplate: false, progress };
    return { phase: "back", hint: "Hold still", wantTemplate: spaced, progress };
  }

  /** The screen made a template from the frame `step` asked for. */
  accept(template: T, score: number, now: number): void {
    this.probes.push(template);
    this.lastQuality.push(score);
    this.lastAt = now;
    if (this.phaseNow === "front" && this.probes.length >= Math.max(2, Math.ceil(this.need / 2))) this.phaseNow = "turn";
    else if (this.phaseNow === "back" && this.probes.length >= this.need) this.phaseNow = "done";
  }
}
