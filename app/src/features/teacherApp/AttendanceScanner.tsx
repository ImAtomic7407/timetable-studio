import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQrScanner } from "../auth/useQrScanner";
import { CameraSwitch } from "../auth/CameraSwitch";
import { ApiError } from "../../data/api/apiClient";
import { tick } from "./tick";
import { WORDS, hapticTick, isNative } from "../../native";
import { CHECK, Icon } from "./icons";
import { useStudentPhoto } from "./rowPhotos";
import { SHOW_MS, classAttendanceApi, initials, scanCard, type ScanCard, type ScanResult } from "./classAttendance";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** The last part of that, when it slides away. */
const FADE_MS = 240;

type Shown = ScanCard & { at: number };

/**
 * The camera, reading students' codes one after another. Each scan shows at
 * the bottom of the screen for two seconds (or until the next one): the
 * student's photo, full name, roll no. and father's name, so the teacher can
 * see the card belongs to the student holding it. It never takes a tap.
 */
export function Scanner({ sheetId, onScanned, onClosed }: {
  sheetId: string;
  onScanned: (r: ScanResult) => void;
  /** The class is no longer on: the server stopped taking scans. */
  onClosed: () => void;
}) {
  const [shown, setShown] = useState<Shown | null>(null);
  const [leaving, setLeaving] = useState<number | null>(null);
  const last = useRef<{ code: string; t: number } | null>(null);
  const resumeRef = useRef<() => void>(() => {});

  const take = useCallback(async (raw: string) => {
    const code = raw.trim();
    const seen = last.current;
    // The same code held in front of the camera is one scan, not one a second.
    if (!code || (seen && seen.code === code && Date.now() - seen.t < 2500)) { resumeRef.current(); return; }
    last.current = { code, t: Date.now() };
    try {
      const r = await classAttendanceApi.scan(sheetId, code);
      const card = scanCard(r);
      tick(card.tone === "ok");
      if (card.tone === "ok") hapticTick();
      setShown({ ...card, at: Date.now() });
      onScanned(r);
    } catch (e) {
      tick(false);
      setShown({ tone: "bad", title: "Not marked", body: errText(e), father: null, phone: null, photoOf: null, person: false, at: Date.now() });
      if (e instanceof ApiError && e.code === "scan_closed") { onClosed(); return; }
    }
    window.setTimeout(() => resumeRef.current(), 600);
  }, [sheetId, onScanned, onClosed]);

  const onDecode = useCallback((code: string) => { void take(code); }, [take]);
  const { videoRef, status, errorMessage, startCamera, resume, canSwitch, switching, switchCamera } = useQrScanner(onDecode, true);
  resumeRef.current = resume;
  useEffect(() => { void startCamera(); }, [startCamera]);

  // A scan stays two seconds and slides away; the next one replaces it straight away.
  useEffect(() => {
    if (!shown) return;
    const fade = window.setTimeout(() => setLeaving(shown.at), SHOW_MS - FADE_MS);
    const gone = window.setTimeout(() => setShown((s) => (s?.at === shown.at ? null : s)), SHOW_MS);
    return () => { window.clearTimeout(fade); window.clearTimeout(gone); };
  }, [shown]);

  const idle = status === "starting" ? "Starting the camera…"
    : status === "denied" ? (isNative() ? WORDS.cameraOff : "The camera is blocked. Allow it in the browser’s site settings, then try again.")
    : status === "insecure" ? "The camera needs a secure (https) address."
    : status === "unavailable" ? "No camera found on this device."
    : status === "error" ? (errorMessage ?? "The camera could not start.")
    : "Camera off";

  return (
    <section className="ca-scan" aria-label="Scan students' codes">
      {/* Only the frame restarts on a scan: the camera picture itself is never rebuilt. */}
      <div className={`ca-cam${shown ? ` f-${shown.tone}` : ""}`}>
        <video ref={videoRef} playsInline muted autoPlay data-live={status === "active"} />
        {status === "active" ? <span className="ca-frame" aria-hidden="true" key={shown?.at} /> : <span className="ca-idle">{idle}</span>}
        <CameraSwitch over status={status} canSwitch={canSwitch} switching={switching} onSwitch={() => void switchCamera()} />
      </div>
      <Strip sheetId={sheetId} shown={shown} leaving={!!shown && leaving === shown.at} />
    </section>
  );
}

/** The last scan, fixed to the bottom of the screen. */
function Strip({ sheetId, shown, leaving }: { sheetId: string; shown: Shown | null; leaving: boolean }) {
  const [host, setHost] = useState<Element | null>(null);
  useEffect(() => { setHost(document.querySelector(".tapp") ?? document.body); }, []);

  const url = useStudentPhoto(sheetId, shown?.photoOf ?? null);
  if (!host) return null;
  return createPortal(
    <div className="ca-strip-wrap" aria-live="polite" aria-atomic="true">
      {shown && (
        <div className={`ca-strip t-${shown.tone}${leaving ? " out" : ""}`} key={shown.at} style={{ ["--life" as string]: `${SHOW_MS}ms` }}>
          {shown.person
            ? <span className="ca-face">{url ? <img src={url} alt="" /> : <span aria-hidden="true">{initials(shown.title)}</span>}</span>
            : <span className="ca-face bad" aria-hidden="true">!</span>}
          <span className="ca-strip-text">
            <b>{shown.title}</b>
            {shown.father && <span className="ca-father">{shown.father}</span>}
            {shown.phone && <span className="ca-father">{shown.phone}</span>}
            <small>{shown.tone === "ok" && <Icon d={CHECK} size={14} />}{shown.body}</small>
          </span>
          <i className="ca-life" aria-hidden="true" />
        </div>
      )}
    </div>,
    host,
  );
}

