// Face engine: find the face (YuNet), straighten it with the 5 landmarks, make a
// face template (SFace or AuraFace). Pure functions plus session loading, so the
// same code runs in the browser and in node (see test/).
//
// Pictures are {data: Uint8ClampedArray RGBA, width, height}.

export const DETECT_SIZE = 640;
// Where the eyes, nose and mouth corners sit in a straightened 112x112 face.
// Order is as seen in the picture: left eye, right eye, nose, left mouth, right mouth.
export const TEMPLATE_112 = [
  [38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041],
];

// ---------------------------------------------------------------- detector

/** Shrink to fit 640x640 (never enlarge), pad with black, return BGR floats 0..255, NCHW. */
export function letterboxBGR(pic) {
  const S = DETECT_SIZE;
  const scale = Math.min(1, S / pic.width, S / pic.height);
  const w = Math.round(pic.width * scale);
  const h = Math.round(pic.height * scale);
  const plane = S * S;
  const out = new Float32Array(3 * plane);
  const src = pic.data;
  for (let y = 0; y < h; y++) {
    const fy = Math.min(pic.height - 1, (y + 0.5) / scale - 0.5);
    const y0 = Math.max(0, Math.floor(fy)), y1 = Math.min(pic.height - 1, y0 + 1), wy = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(pic.width - 1, (x + 0.5) / scale - 0.5);
      const x0 = Math.max(0, Math.floor(fx)), x1 = Math.min(pic.width - 1, x0 + 1), wx = fx - x0;
      const i00 = (y0 * pic.width + x0) * 4, i10 = (y0 * pic.width + x1) * 4;
      const i01 = (y1 * pic.width + x0) * 4, i11 = (y1 * pic.width + x1) * 4;
      const o = y * S + x;
      for (let c = 0; c < 3; c++) {
        const v = (src[i00 + c] * (1 - wx) + src[i10 + c] * wx) * (1 - wy) + (src[i01 + c] * (1 - wx) + src[i11 + c] * wx) * wy;
        out[(2 - c) * plane + o] = v; // RGB in, BGR plane order out
      }
    }
  }
  return { tensor: out, scale };
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

function iou(a, b) {
  const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return inter / (a.w * a.h + b.w * b.h - inter || 1);
}

/** Greedy non-maximum suppression, highest score first. */
export function nms(faces, iouLimit) {
  const sorted = [...faces].sort((a, b) => b.score - a.score);
  const kept = [];
  for (const f of sorted) if (kept.every((k) => iou(k, f) < iouLimit)) kept.push(f);
  return kept;
}

/** Turn YuNet's 12 output arrays into faces in 640-space (before undoing the shrink). */
export function decodeYuNet(out, { scoreThreshold = 0.7, nmsThreshold = 0.3 } = {}) {
  const faces = [];
  for (const stride of [8, 16, 32]) {
    const cols = DETECT_SIZE / stride;
    const cls = out[`cls_${stride}`], obj = out[`obj_${stride}`], bbox = out[`bbox_${stride}`], kps = out[`kps_${stride}`];
    const cells = cols * cols;
    for (let i = 0; i < cells; i++) {
      const score = Math.sqrt(clamp01(cls[i]) * clamp01(obj[i]));
      if (score < scoreThreshold) continue;
      const r = Math.floor(i / cols), c = i % cols;
      const cx = (c + bbox[i * 4]) * stride, cy = (r + bbox[i * 4 + 1]) * stride;
      const w = Math.exp(bbox[i * 4 + 2]) * stride, h = Math.exp(bbox[i * 4 + 3]) * stride;
      const lm = [];
      for (let n = 0; n < 5; n++) lm.push((kps[i * 10 + n * 2] + c) * stride, (kps[i * 10 + n * 2 + 1] + r) * stride);
      faces.push({ x: cx - w / 2, y: cy - h / 2, w, h, score, lm });
    }
  }
  return nms(faces, nmsThreshold);
}

/** Move a face from 640-space back to picture pixels. */
export function unscaleFace(f, scale) {
  const k = 1 / scale;
  return { x: f.x * k, y: f.y * k, w: f.w * k, h: f.h * k, score: f.score, lm: f.lm.map((v) => v * k) };
}

// ---------------------------------------------------------------- straightening

/** Best turn+scale+shift taking src points onto dst points: dst = [a -b; b a] * src + t. */
export function similarityFit(src, dst) {
  const n = src.length;
  let msx = 0, msy = 0, mdx = 0, mdy = 0;
  for (let i = 0; i < n; i++) { msx += src[i][0]; msy += src[i][1]; mdx += dst[i][0]; mdy += dst[i][1]; }
  msx /= n; msy /= n; mdx /= n; mdy /= n;
  let num1 = 0, num2 = 0, den = 0;
  for (let i = 0; i < n; i++) {
    const sx = src[i][0] - msx, sy = src[i][1] - msy, dx = dst[i][0] - mdx, dy = dst[i][1] - mdy;
    num1 += sx * dx + sy * dy;
    num2 += sx * dy - sy * dx;
    den += sx * sx + sy * sy;
  }
  const a = num1 / den, b = num2 / den;
  return { a, b, tx: mdx - (a * msx - b * msy), ty: mdy - (b * msx + a * msy) };
}

export function landmarkPairs(lm) { return [[lm[0], lm[1]], [lm[2], lm[3]], [lm[4], lm[5]], [lm[6], lm[7]], [lm[8], lm[9]]]; }

/** Cut out the face, upright and 112x112, sampling the full-size picture. Returns RGBA. */
export function alignFace(pic, lm) {
  const { a, b, tx, ty } = similarityFit(landmarkPairs(lm), TEMPLATE_112);
  const det = a * a + b * b;
  const out = new Uint8ClampedArray(112 * 112 * 4);
  const { data, width, height } = pic;
  for (let v = 0; v < 112; v++) {
    for (let u = 0; u < 112; u++) {
      const px = u - tx, py = v - ty;
      const sx = (a * px + b * py) / det, sy = (-b * px + a * py) / det;
      const o = (v * 112 + u) * 4;
      if (sx < 0 || sy < 0 || sx > width - 1 || sy > height - 1) { out[o + 3] = 255; continue; }
      const x0 = Math.floor(sx), y0 = Math.floor(sy), x1 = Math.min(width - 1, x0 + 1), y1 = Math.min(height - 1, y0 + 1);
      const wx = sx - x0, wy = sy - y0;
      for (let c = 0; c < 3; c++) {
        out[o + c] = (data[(y0 * width + x0) * 4 + c] * (1 - wx) + data[(y0 * width + x1) * 4 + c] * wx) * (1 - wy)
          + (data[(y1 * width + x0) * 4 + c] * (1 - wx) + data[(y1 * width + x1) * 4 + c] * wx) * wy;
      }
      out[o + 3] = 255;
    }
  }
  return out;
}

// ---------------------------------------------------------------- templates

export const RECOGNISERS = {
  sface: { label: "SFace (light)", file: "sface.onnx", mean: 0, std: 1, size: 128, threshold: 0.45 },
  aura: { label: "AuraFace (heavier, more accurate)", file: "auraface.onnx", mean: 127.5, std: 127.5, size: 512, threshold: 0.4 },
};

/** Straightened RGBA face to NCHW RGB floats the recogniser expects. */
export function faceTensor(rgba112, { mean, std }) {
  const plane = 112 * 112;
  const t = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) for (let c = 0; c < 3; c++) t[c * plane + i] = (rgba112[i * 4 + c] - mean) / std;
  return t;
}

export function l2(v) {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i] * v[i];
  const k = 1 / (Math.sqrt(s) || 1);
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] * k;
  return out;
}

export function cosine(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

// ---------------------------------------------------------------- sessions

async function fetchWithProgress(url, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const total = Number(res.headers.get("content-length")) || 0;
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    if (onProgress && total) onProgress(got / total);
  }
  const buf = new Uint8Array(got);
  let at = 0;
  for (const c of chunks) { buf.set(c, at); at += c.length; }
  return buf;
}

/** provider: "wasm" (processor) or "webgpu" (graphics chip). Falls back to wasm. */
export async function createSession(ort, url, provider, onProgress) {
  const bytes = await fetchWithProgress(url, onProgress);
  const tryProviders = provider === "wasm" ? ["wasm"] : [provider, "wasm"];
  let lastErr;
  for (const p of tryProviders) {
    try {
      const session = await ort.InferenceSession.create(bytes, { executionProviders: [p], graphOptimizationLevel: "all" });
      return { session, provider: p };
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

export class Engine {
  constructor(ort) { this.ort = ort; this.detector = null; this.recognisers = {}; this.providers = {}; }

  setDetector(session) { this.detector = session; }
  setRecogniser(key, session, provider) { this.recognisers[key] = session; this.providers[key] = provider; }

  /** Faces found in the picture, biggest first. */
  async detect(pic, opts = {}) {
    const { tensor, scale } = letterboxBGR(pic);
    const out = await this.detector.run({ input: new this.ort.Tensor("float32", tensor, [1, 3, DETECT_SIZE, DETECT_SIZE]) });
    const raw = {};
    for (const k of Object.keys(out)) raw[k] = out[k].data;
    return decodeYuNet(raw, opts).map((f) => unscaleFace(f, scale)).sort((a, b) => b.w * b.h - a.w * a.h);
  }

  /** Face template (unit length) for a face found by detect(). */
  async embed(key, pic, face) {
    const spec = RECOGNISERS[key];
    const aligned = alignFace(pic, face.lm);
    const input = faceTensor(aligned, spec);
    const session = this.recognisers[key];
    const out = await session.run({ [session.inputNames[0]]: new this.ort.Tensor("float32", input, [1, 3, 112, 112]) });
    return l2(out[session.outputNames[0]].data);
  }
}

// ---------------------------------------------------------------- quality

/** Rough turn of the head: where the nose sits between the eyes (0.5 = facing the camera). */
export function headTurn(lm) {
  const eyes = lm[2] - lm[0];
  return eyes > 1 ? (lm[4] - lm[0]) / eyes : 0.5;
}
