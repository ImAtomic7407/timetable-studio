// Types for engine.js (plain JavaScript so the Face Lab and the kiosk can load it without a build step).

/** A camera frame as ImageData-like pixels (RGBA). */
export type Pic = { data: Uint8ClampedArray; width: number; height: number };

/** A face found in a picture: box, five landmarks as x,y pairs (eyes, nose, mouth corners) and a score. */
export type Face = { x: number; y: number; w: number; h: number; lm: number[]; score: number };

export type RecogniserSpec = { label: string; file: string; mean: number; std: number; size: number; threshold: number };

export const DETECT_SIZE: number;
export const RECOGNISERS: Record<"sface" | "aura", RecogniserSpec>;

export function l2(v: ArrayLike<number>): Float32Array;
export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number;
/** Rough turn of the head: 0.5 faces the camera, lower and higher mean turned either way. */
export function headTurn(lm: number[]): number;

// The ONNX runtime is handed in, so this file never imports it.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Ort = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Session = any;

export function createSession(
  ort: Ort,
  url: string,
  provider: "wasm" | "webgpu",
  onProgress?: (fraction: number) => void,
): Promise<{ session: Session; provider: string }>;

export class Engine {
  constructor(ort: Ort);
  setDetector(session: Session): void;
  setRecogniser(key: string, session: Session, provider: string): void;
  detect(pic: Pic, opts?: { scoreThreshold?: number; nmsThreshold?: number }): Promise<Face[]>;
  embed(key: "sface" | "aura", pic: Pic, face: Face): Promise<Float32Array>;
}
