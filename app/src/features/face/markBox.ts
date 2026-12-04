/**
 * The rules of marking a teacher in by face at the attendance desk, with no
 * camera and no model in them so they can be tested alone.
 *
 * The camera picture shows a rounded box (the same one cards are held in). Only
 * a face inside it counts: one face, big enough, facing the camera. Once it has
 * held still for a moment the screen takes two reads of it a little apart and
 * sends them; the server says who it is. Then the desk rests until the box is
 * empty, so one person standing there is one mark, not one a second. After three
 * refusals in a row it stops trying for that person and asks for their card.
 */
import type { Frame, Look } from "./faceScan";

/** A rectangle in the camera picture's own pixels. */
export type Rect = { left: number; top: number; right: number; bottom: number };

/** The box as a share of the camera area on screen. The CSS draws the same box (`.att-cam-frame`). */
export const BOX = { left: 0.24, right: 0.76, top: 0.18, bottom: 0.82 } as const;
/** The camera area on screen is 4:3 and the picture fills it (cropped, not squeezed). */
export const SCREEN_ASPECT = 4 / 3;

export const DESK = {
  /** Faces the finder is less sure of than this are not faces at all. */
  minSeen: 0.6,
  /** And at least this sure to be read. */
  minScore: 0.8,
  /** Face height as a share of the box height. */
  minHeight: 0.4,
  maxHeight: 1.1,
  /** |turn − 0.5| at most this to count as facing the camera (no head turn asked for). */
  facing: 0.09,
  /** Frames in a row the face must hold still before the first read. */
  steadyFrames: 2,
  /** How far the face may move between two frames and still be "still", as a share of the box width. */
  steadyMove: 0.06,
  /** Between the two reads. */
  spacingMs: 300,
  reads: 2,
  /** After an answer: at least this long, and then until the box has been empty this long. */
  restMs: 2500,
  clearMs: 800,
  /** After a refusal the same person may try again after this long, up to `maxFails` tries. */
  retryMs: 1200,
  maxFails: 3,
} as const;

/** Where the on-screen box falls in the camera picture, given how the picture is cropped to fit. */
export function boxInPicture(width: number, height: number, aspect = SCREEN_ASPECT): Rect {
  let visW = width;
  let visH = height;
  if (width / height > aspect) visW = height * aspect;
  else visH = width / aspect;
  const x0 = (width - visW) / 2;
  const y0 = (height - visH) / 2;
  // The picture is shown mirrored; the box is centred, so left and right are the same either way.
  return {
    left: x0 + BOX.left * visW,
    right: x0 + BOX.right * visW,
    top: y0 + BOX.top * visH,
    bottom: y0 + BOX.bottom * visH,
  };
}

export type BoxProblem = "fine" | "empty" | "many" | "far" | "close" | "turned" | "unclear";

export const BOX_TEXT: Record<BoxProblem, string> = {
  fine: "Hold still",
  empty: "Look into the box",
  many: "One person at a time",
  far: "Come closer",
  close: "Step back a little",
  turned: "Look straight at the camera",
  unclear: "A bit more light on your face",
};

const inside = (f: Look, box: Rect) => f.cx >= box.left && f.cx <= box.right && f.cy >= box.top && f.cy <= box.bottom;

/** The faces that count: seen clearly enough to be a face, with their middle inside the box. */
export function facesInBox(frame: Frame, box: Rect): Look[] {
  return frame.faces.filter((f) => f.score >= DESK.minSeen && inside(f, box));
}

export function judgeBox(frame: Frame, box: Rect): BoxProblem {
  const faces = facesInBox(frame, box);
  if (faces.length === 0) return "empty";
  if (faces.length > 1) return "many";
  const f = faces[0];
  const share = f.h / (box.bottom - box.top);
  if (share < DESK.minHeight) return "far";
  if (share > DESK.maxHeight) return "close";
  if (f.score < DESK.minScore) return "unclear";
  if (Math.abs(f.turn - 0.5) > DESK.facing) return "turned";
  return "fine";
}

export type DeskStep = {
  /** One calm line under the picture, or null to leave the last answer showing. */
  hint: string | null;
  /** Read the face in the box from this frame now, then call `accept`. */
  wantRead: boolean;
  /** The face to read: the one clear face inside the box. */
  face?: Look;
};

type State = "looking" | "sending" | "resting";

export class DeskLook<T = Float32Array> {
  reads: T[] = [];
  private state: State = "looking";
  private steady = 0;
  private last: Look | null = null;
  private lastReadAt = -Infinity;
  private answeredAt = -Infinity;
  private clearSince: number | null = null;
  private fails = 0;
  private lastOk = true;

  /** Three refusals in a row: the person is asked for their card until they step away. */
  get gaveUp(): boolean {
    return this.fails >= DESK.maxFails;
  }

  step(frame: Frame, now: number): DeskStep {
    const box = boxInPicture(frame.width, frame.height);
    const problem = judgeBox(frame, box);

    if (this.state === "sending") return { hint: null, wantRead: false };

    if (this.state === "resting") {
      if (problem === "empty") this.clearSince ??= now;
      else this.clearSince = null;
      const rested = now - this.answeredAt >= DESK.restMs;
      const cleared = this.clearSince !== null && now - this.clearSince >= DESK.clearMs;
      // The box emptied: the next person starts afresh.
      if (rested && cleared) {
        this.fails = 0;
        this.toLooking();
      } else if (!this.lastOk && !this.gaveUp && now - this.answeredAt >= DESK.retryMs) {
        // Not recognised: the same person may simply try again.
        this.toLooking();
      } else {
        return { hint: this.gaveUp ? "Not recognised. Show your card." : null, wantRead: false };
      }
    }

    if (problem !== "fine") {
      this.steady = 0;
      this.last = null;
      this.reads = [];
      return { hint: BOX_TEXT[problem], wantRead: false };
    }
    const f = facesInBox(frame, box)[0];
    const moved = this.last ? Math.hypot(f.cx - this.last.cx, f.cy - this.last.cy) / (box.right - box.left) : 0;
    this.last = f;
    if (moved > DESK.steadyMove) {
      this.steady = 1;
      this.reads = [];
      return { hint: BOX_TEXT.fine, wantRead: false };
    }
    this.steady++;
    const wantRead = this.steady >= DESK.steadyFrames && now - this.lastReadAt >= DESK.spacingMs;
    return wantRead ? { hint: BOX_TEXT.fine, wantRead, face: f } : { hint: BOX_TEXT.fine, wantRead };
  }

  /** The screen read the face from the frame `step` asked for. Returns true when it is time to send. */
  accept(read: T, now: number): boolean {
    this.reads.push(read);
    this.lastReadAt = now;
    if (this.reads.length < DESK.reads) return false;
    this.state = "sending";
    return true;
  }

  /** The server answered (or could not be reached). The desk rests before looking again. */
  answered(ok: boolean, now: number): void {
    this.state = "resting";
    this.answeredAt = now;
    this.clearSince = null;
    this.lastOk = ok;
    this.fails = ok ? 0 : this.fails + 1;
    this.reads = [];
  }

  private toLooking() {
    this.state = "looking";
    this.steady = 0;
    this.last = null;
    this.reads = [];
    this.lastReadAt = -Infinity;
  }
}
