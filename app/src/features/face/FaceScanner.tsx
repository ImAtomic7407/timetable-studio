import type { ReactNode } from "react";
import { Icon } from "../../ui/Icon";
import { CameraSwitch } from "../auth/CameraSwitch";
import { FIRST_DOWNLOAD_MB, type useFaceScan } from "./useFaceScan";
import "./face.css";

type Scan = ReturnType<typeof useFaceScan>;

/**
 * The camera window for a face: a fixed oval to line up with, one calm line of
 * words, and the switch-camera button under it. No box, dots or mesh follow the
 * face. `override` replaces the words (for example "Checking…") and sets the
 * window's colour.
 */
export function FaceScanner({
  scan,
  override,
  idle,
}: {
  scan: Scan;
  override?: { stage: "checking" | "identified" | "failed"; line: ReactNode };
  idle?: ReactNode;
}) {
  const { view, cameraStatus } = scan;
  const stage = override?.stage ?? view.stage;

  let line: ReactNode = idle ?? "";
  if (override) line = override.line;
  else if (view.stage === "loading") {
    const p = view.progress;
    line = view.firstTime ? (
      <>
        Getting the face reader ready{p && p.fraction > 0 && p.fraction < 1 ? ` — ${Math.round(p.fraction * 100)}%` : "…"}
        <small>One time only on this computer, about {FIRST_DOWNLOAD_MB} MB</small>
      </>
    ) : (
      "Getting ready…"
    );
  } else if (view.stage === "scanning") line = view.hint;
  else if (view.stage === "done") line = "Got it";
  else if (view.stage === "failed") line = view.message;

  const bad = (override?.stage ?? view.stage) === "failed";
  const loadFraction = view.stage === "loading" && view.firstTime && view.progress ? view.progress.fraction : null;

  return (
    <div className="face-scan">
      <div className="face-window" data-stage={stage}>
        {/* Stays mounted: the stream is attached to this element. */}
        <video ref={scan.videoRef} className="face-video" playsInline muted autoPlay data-live={cameraStatus === "active"} />
        {cameraStatus === "active" ? (
          <div className="face-guide" />
        ) : (
          <div className="face-placeholder"><Icon name="eye" size={34} /></div>
        )}
      </div>

      <CameraSwitch status={cameraStatus} canSwitch={scan.canSwitch} switching={scan.switching} onSwitch={() => void scan.switchCamera()} />

      <div className={`face-line${bad ? " bad" : ""}`} aria-live="polite">{line}</div>

      {view.stage === "scanning" && (
        <div className="face-bar" aria-hidden="true"><i style={{ transform: `scaleX(${Math.max(0.04, view.progress)})` }} /></div>
      )}
      {loadFraction !== null && (
        <div className="face-bar" aria-hidden="true"><i style={{ transform: `scaleX(${Math.max(0.02, loadFraction)})` }} /></div>
      )}
    </div>
  );
}
