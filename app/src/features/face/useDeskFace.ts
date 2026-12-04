import { useEffect, useRef, useState, type RefObject } from "react";
import { headTurn } from "@face/engine";
import { loadEngine, modelsCached, type Progress } from "./faceEngine";
import { DeskLook } from "./markBox";
import type { Look } from "./faceScan";

export type DeskFaceView =
  | { stage: "off" }
  /** Getting the models; `firstTime` is the one-off big download on this computer. */
  | { stage: "loading"; firstTime: boolean; progress: Progress | null }
  | { stage: "ready"; hint: string }
  | { stage: "failed"; message: string };

/** The picture sent to the face finder: the camera frame, no larger than needed. */
const MAX_WIDTH = 960;
const IDLE_MS = 90;

type Options = {
  /** The camera's video, shared with the card reader. */
  videoRef: RefObject<HTMLVideoElement | null>;
  /** Get the models ready (the desk pressed Mark and faces are allowed). */
  wanted: boolean;
  /** The camera is showing a picture. */
  live: boolean;
  /** Two reads of the face in the box: send them. Resolves true when the server knew the face. */
  onReads: (reads: Float32Array[]) => Promise<boolean>;
};

/**
 * Faces at the attendance desk, on the same camera as the cards. Nothing is
 * drawn over the picture and no picture leaves the page: only the two reads go
 * out through `onReads`.
 */
export function useDeskFace({ videoRef, wanted, live, onReads }: Options): DeskFaceView {
  const [view, setView] = useState<DeskFaceView>({ stage: "off" });
  const [engine, setEngine] = useState<Awaited<ReturnType<typeof loadEngine>> | null>(null);
  const onReadsRef = useRef(onReads);
  onReadsRef.current = onReads;

  // Warm the models as soon as the desk starts marking, while the camera opens.
  useEffect(() => {
    if (!wanted) {
      setView({ stage: "off" });
      return;
    }
    if (engine) return;
    let gone = false;
    void (async () => {
      setView({ stage: "loading", firstTime: !(await modelsCached()), progress: null });
      try {
        const ready = await loadEngine((progress) => !gone && setView((v) => (v.stage === "loading" ? { ...v, progress } : v)));
        if (!gone) setEngine(ready);
      } catch (err) {
        if (!gone) setView({ stage: "failed", message: err instanceof Error ? err.message : "The face reader could not start" });
      }
    })();
    return () => {
      gone = true;
    };
  }, [wanted, engine]);

  useEffect(() => {
    if (!wanted || !live || !engine) return;
    let stopped = false;
    const desk = new DeskLook<Float32Array>();
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    setView({ stage: "ready", hint: "Look into the box" });
    let shown = "";
    const show = (hint: string | null) => {
      if (hint === null || hint === shown) return;
      shown = hint;
      setView({ stage: "ready", hint });
    };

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
          const step = desk.step({ width: canvas.width, height: canvas.height, faces: looks }, performance.now());
          show(step.hint);
          if (step.wantRead && step.face) {
            // Read the one face the box rules picked, not whoever else is in the picture.
            const read = await engine.embed("aura", pic, faces[looks.indexOf(step.face)]);
            if (stopped) return;
            if (desk.accept(read, performance.now())) {
              show("Checking…");
              const ok = await onReadsRef.current(desk.reads).catch(() => false);
              if (stopped) return;
              desk.answered(ok, performance.now());
              shown = "";
            }
          }
        } catch (err) {
          stopped = true;
          setView({ stage: "failed", message: err instanceof Error ? err.message : "The face reader stopped" });
          return;
        }
        await new Promise((r) => setTimeout(r, IDLE_MS));
      }
    };
    void loop();
    return () => {
      stopped = true;
    };
  }, [wanted, live, engine, videoRef]);

  return view;
}
