import { useCallback, useEffect, useRef, useState } from "react";
import { useQrScanner } from "../auth/useQrScanner";
import { CameraSwitch } from "../auth/CameraSwitch";
import { tick } from "../teacherApp/tick";
import { isNative } from "../../native";
import { Modal } from "../../ui/Modal";
import { cameraWords, libraryApi } from "./library";
import "./library.css";

/**
 * Students › Scan a card: hold a student's card to the webcam and their page
 * opens. Only the server reads the card (a copied or old one is refused there);
 * nothing is counted at the library desk.
 */
export function ScanCardModal({ onFound, onClose }: { onFound: (studentId: string) => void; onClose: () => void }) {
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const resumeRef = useRef<() => void>(() => {});
  const busyRef = useRef(false);

  const onDecode = useCallback((raw: string) => {
    const code = raw.trim();
    if (!code || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    libraryApi.byCode(code).then(
      (r) => { tick(true); onFound(r.studentId); },
      (e: unknown) => {
        tick(false);
        setProblem(e instanceof Error ? e.message : String(e));
        busyRef.current = false;
        setBusy(false);
        window.setTimeout(() => resumeRef.current(), 1200);
      },
    );
  }, [onFound]);

  const { videoRef, status, errorMessage, startCamera, resume, canSwitch, switching, switchCamera } = useQrScanner(onDecode, true);
  resumeRef.current = resume;
  useEffect(() => { void startCamera(); }, [startCamera]);
  const idle = cameraWords(status, errorMessage ?? null, isNative());

  return (
    <Modal title="Scan a student's card" onClose={onClose} footer={<button className="btn" onClick={onClose}>Close</button>}>
      <div className={`lib-cam lib-cam-small${problem ? " f-bad" : ""}`}>
        <video ref={videoRef} playsInline muted autoPlay data-live={status === "active"} />
        {status === "active" ? <span className="lib-frame" aria-hidden="true" />
          : (
            <span className="lib-idle">
              {idle.text}
              {idle.retry && <button type="button" className="btn sm" onClick={() => void startCamera()}>Try again</button>}
            </span>
          )}
        <CameraSwitch over status={status} canSwitch={canSwitch} switching={switching} onSwitch={() => void switchCamera()} />
      </div>
      <p className={`lib-scan-line${problem ? " is-bad" : ""}`} aria-live="polite">
        {busy ? "Reading the card…" : problem ?? "Hold the card in the frame. Their page opens."}
      </p>
    </Modal>
  );
}
