import { useCallback, useEffect, useRef, useState } from "react";
import { headTurn } from "@face/engine";
import type { Engine } from "@face/engine";
import { useCamera } from "../auth/useCamera";
import { FIRST_DOWNLOAD_MB, loadEngine, modelsCached, type Progress } from "./faceEngine";
import { Scan, type Look, type Phase } from "./faceScan";

export type ScanResult = { templates: Float32Array[]; quality: number };

export type ScanView =
  | { stage: "idle" }
  /** Getting the models. `firstTime` means the one-off big download on this computer. */
  | { stage: "loading"; firstTime: boolean; progress: Progress | null }
  | { stage: "scanning"; hint: string; phase: Phase; progress: number }
  | { stage: "done" }
  | { stage: "failed"; message: string };

/** The picture sent to the face finder: the camera frame, no larger than needed. */
const MAX_WIDTH = 960;
const IDLE_MS = 70;

type Options = {
  /** How many templates to collect (3 to 5; the server's range). */
  need: number;
  onDone: (result: ScanResult) => void;
};

/**
 * Camera + models + the scan rules. Nothing is drawn over the picture and no
 * picture leaves the page: only the finished templates come out, through `onDone`.
 */
export function useFaceScan({ need, onDone }: Options) {
  const camera = useCamera({
    prefer: "user",
    storageKey: "face",
    fallback: "You can sign in with your username and password instead.",
    ideal: { width: 1280, height: 720 },
  });
  const { videoRef, status: cameraStatus, startCamera, stopCamera } = camera;
  const [view, setView] = useState<ScanView>({ stage: "idle" });
  const [engine, setEngine] = useState<Engine | null>(null);
  const [running, setRunning] = useState(false);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  /** Open the camera and get the models; the scan itself starts once both are ready. */
  const begin = useCallback(async () => {
    setRunning(false);
    setView({ stage: "loading", firstTime: false, progress: null });
    try {
      const cached = await modelsCached();
      setView({ stage: "loading", firstTime: !cached, progress: null });
      const [, ready] = await Promise.all([
        startCamera(),
        loadEngine((progress) => setView((v) => (v.stage === "loading" ? { ...v, progress } : v))),
      ]);
      setEngine(ready);
      setRunning(true);
    } catch (err) {
      setView({ stage: "failed", message: err instanceof Error ? err.message : "The face scan could not start" });
    }
  }, [startCamera]);

  const cancel = useCallback(() => {
    setRunning(false);
    stopCamera();
    setView({ stage: "idle" });
  }, [stopCamera]);

  useEffect(() => {
    if (!running || !engine) return;
    if (cameraStatus === "denied" || cameraStatus === "unavailable" || cameraStatus === "insecure" || cameraStatus === "error") {
      setRunning(false);
      setView({ stage: "failed", message: camera.errorMessage ?? "The camera could not be used" });
      return;
    }
    if (cameraStatus !== "active") return;

    let stopped = false;
    const scan = new Scan<Float32Array>(need);
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    setView({ stage: "scanning", hint: "Look at the camera", phase: "front", progress: 0 });

    const loop = async () => {
      while (!stopped) {
        const video = videoRef.current;
        if (!video || video.readyState < 2 || !video.videoWidth) {
          await new Promise((r) => setTimeout(r, IDLE_MS));
          continue;
        }
        try {
          const k = Math.min(1, MAX_WIDTH / video.videoWidth);
          canvas.width = Math.round(video.videoWidth * k);
          canvas.height = Math.round(video.videoHeight * k);
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const pic = ctx.getImageData(0, 0, canvas.width, canvas.height);

          const faces = await engine.detect(pic);
          if (stopped) return;
          const looks: Look[] = faces.map((f) => ({ cx: f.x + f.w / 2, cy: f.y + f.h / 2, w: f.w, h: f.h, score: f.score, turn: headTurn(f.lm) }));
          const step = scan.step({ width: canvas.width, height: canvas.height, faces: looks }, performance.now());
          if (step.phase === "timeout") {
            stopped = true;
            stopCamera();
            setRunning(false);
            setView({ stage: "failed", message: "That took too long. Try again, face the camera in good light." });
            return;
          }
          if (step.wantTemplate) {
            const template = await engine.embed("aura", pic, faces[0]);
            if (stopped) return;
            scan.accept(template, faces[0].score, performance.now());
          }
          if (scan.done) {
            stopped = true;
            stopCamera();
            setRunning(false);
            setView({ stage: "done" });
            onDoneRef.current({ templates: scan.probes, quality: scan.quality });
            return;
          }
          setView({ stage: "scanning", hint: step.hint, phase: step.phase, progress: Math.min(1, scan.probes.length / need) });
        } catch (err) {
          stopped = true;
          stopCamera();
          setRunning(false);
          setView({ stage: "failed", message: err instanceof Error ? err.message : "The face scan stopped" });
          return;
        }
        await new Promise((r) => setTimeout(r, IDLE_MS));
      }
    };
    void loop();
    return () => {
      stopped = true;
    };
  }, [running, engine, cameraStatus, need, videoRef, stopCamera, camera.errorMessage]);

  return {
    view,
    begin,
    cancel,
    /** Back to the start after a result has been used or refused. */
    reset: () => setView({ stage: "idle" }),
    videoRef,
    cameraStatus,
    canSwitch: camera.canSwitch,
    switching: camera.switching,
    switchCamera: camera.switchCamera,
  };
}

export { FIRST_DOWNLOAD_MB };
