/**
 * The face models, loaded in this browser. Finding a face and making its
 * template both happen here, on this computer; no picture is ever sent anywhere.
 *
 * The files are big (the recogniser is 261 MB), so the first scan on a computer
 * downloads them once into the browser's cache and every later scan starts from
 * there. The runner is only loaded when someone starts a scan, so the sign-in
 * page itself stays light.
 *
 * The models are YuNet (MIT) and AuraFace (Apache-2.0). Copy them in with
 * `cd app && npm run models`.
 */
import { Engine, RECOGNISERS, createSession } from "@face/engine";
import { MODEL_CACHE, OLD_MODEL_CACHES, checkModelResponse } from "./modelFetch";

const BASE = import.meta.env.BASE_URL;

export const MODEL_FILES = {
  detector: { url: `${BASE}models/yunet.onnx`, label: "face finder" },
  recogniser: { url: `${BASE}models/${RECOGNISERS.aura.file}`, label: "face reader" },
} as const;

/** About how much the first scan downloads on a new computer. */
export const FIRST_DOWNLOAD_MB = 262;

export type Progress = { label: string; fraction: number };

async function cacheStore(): Promise<Cache | null> {
  try {
    if (typeof caches === "undefined") return null;
    for (const old of OLD_MODEL_CACHES) void caches.delete(old).catch(() => {});
    return await caches.open(MODEL_CACHE);
  } catch {
    return null;
  }
}

/** True when both model files are already in this browser, so the scan starts at once. */
export async function modelsCached(): Promise<boolean> {
  const store = await cacheStore();
  if (!store) return false;
  const hits = await Promise.all(Object.values(MODEL_FILES).map((f) => store.match(f.url)));
  return hits.every(Boolean);
}

async function download(url: string, onProgress: (fraction: number) => void): Promise<Blob> {
  const res = await fetch(url);
  checkModelResponse(res);
  const total = Number(res.headers.get("content-length")) || 0;
  const reader = res.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value as Uint8Array<ArrayBuffer>);
    got += value.length;
    if (total) onProgress(got / total);
  }
  return new Blob(chunks, { type: "application/octet-stream" });
}

/** Cached bytes if there, else a download that is cached for next time. A blob address the engine can open. */
async function modelAddress(file: { url: string }, onProgress: (fraction: number) => void): Promise<string> {
  const store = await cacheStore();
  const hit = await store?.match(file.url);
  if (hit) return URL.createObjectURL(await hit.blob());
  const blob = await download(file.url, onProgress);
  try {
    await store?.put(file.url, new Response(blob));
  } catch {
    // Out of room, or a private window: it just downloads again next time.
  }
  return URL.createObjectURL(blob);
}

let loading: Promise<Engine> | null = null;

/** The ready engine, loaded once per page. A failed load can be tried again. */
export function loadEngine(onProgress: (p: Progress) => void = () => {}): Promise<Engine> {
  if (!loading) {
    loading = (async () => {
      const ort = await import("onnxruntime-web");
      // A full address, not a path: the dev server rewrites imports of a path starting with "/".
      ort.env.wasm.wasmPaths = new URL(`${BASE}ort/`, self.location.href).href;
      // More than one processor thread needs the page to be cross-origin isolated; without that, one.
      if (!self.crossOriginIsolated) ort.env.wasm.numThreads = 1;

      const engine = new Engine(ort);
      const detector = await modelAddress(MODEL_FILES.detector, (fraction) => onProgress({ label: MODEL_FILES.detector.label, fraction }));
      const d = await createSession(ort, detector, "wasm");
      URL.revokeObjectURL(detector);
      engine.setDetector(d.session);

      const recogniser = await modelAddress(MODEL_FILES.recogniser, (fraction) => onProgress({ label: MODEL_FILES.recogniser.label, fraction }));
      onProgress({ label: "starting", fraction: 1 });
      const r = await createSession(ort, recogniser, "wasm");
      URL.revokeObjectURL(recogniser);
      engine.setRecogniser("aura", r.session, r.provider);
      return engine;
    })().catch((err) => {
      loading = null;
      throw err;
    });
  }
  return loading;
}
