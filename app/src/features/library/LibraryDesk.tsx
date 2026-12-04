import { useCallback, useEffect, useRef, useState } from "react";
import { useQrScanner } from "../auth/useQrScanner";
import { CameraSwitch } from "../auth/CameraSwitch";
import { tick } from "../teacherApp/tick";
import { hapticTick, isNative } from "../../native";
import { useLive } from "../../data/api/live";
import { useStore } from "../../store/store";
import { Person } from "../../shell/Person";
import { cameraWords, libraryApi, scanLine, type DeskStudent, type Inside } from "./library";
import { InsideList, ScanStrip, type Shown } from "./DeskParts";
import "./library.css";

/** How long a scan stays on the strip (unless the next one replaces it). */
const SHOW_MS = 6000;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * The library desk: a webcam reads each student's card. The first scan is in,
 * one within five minutes is ignored, a later one is out. Who is in now is
 * listed beside it, and a visit in progress can be cancelled.
 */
export function LibraryDesk() {
  const { toast } = useStore();
  const [rows, setRows] = useState<Inside[] | null>(null);
  const [shown, setShown] = useState<(Shown & { at: number }) | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const last = useRef<{ code: string; t: number } | null>(null);
  const resumeRef = useRef<() => void>(() => {});
  const photoUrl = useRef<string | null>(null);

  const reload = useCallback(() => { libraryApi.inside().then(setRows, () => setRows((r) => r ?? [])); }, []);
  useEffect(reload, [reload]);
  useLive(["library"], reload);
  useEffect(() => { const t = window.setInterval(() => setNow(new Date()), 30_000); return () => window.clearInterval(t); }, []);

  const show = (s: Shown) => {
    if (photoUrl.current && photoUrl.current !== s.photo) URL.revokeObjectURL(photoUrl.current);
    photoUrl.current = s.photo;
    setShown({ ...s, at: Date.now() });
  };
  useEffect(() => () => { if (photoUrl.current) URL.revokeObjectURL(photoUrl.current); }, []);
  useEffect(() => {
    if (!shown) return;
    const gone = window.setTimeout(() => setShown((s) => (s?.at === shown.at ? null : s)), SHOW_MS);
    return () => window.clearTimeout(gone);
  }, [shown]);

  const photoOf = (s: DeskStudent) => (s.hasPhoto ? libraryApi.photo(s.id).then((b) => URL.createObjectURL(b), () => null) : Promise.resolve(null));

  const take = useCallback(async (raw: string) => {
    const code = raw.trim();
    const seen = last.current;
    // A card held in front of the camera is one scan, not one a second.
    if (!code || (seen && seen.code === code && Date.now() - seen.t < 3000)) { resumeRef.current(); return; }
    last.current = { code, t: Date.now() };
    try {
      const r = await libraryApi.scan(code);
      const line = scanLine(r);
      tick(line.tone !== "wait");
      if (line.tone !== "wait") hapticTick();
      show({ ...line, name: r.student.name, photo: await photoOf(r.student) });
      if (r.action !== "wait") reload();
    } catch (e) {
      tick(false);
      show({ tone: "bad", title: "Not counted", body: errText(e), photo: null });
    }
    window.setTimeout(() => resumeRef.current(), 600);
  }, [reload]); // eslint-disable-line react-hooks/exhaustive-deps

  const onDecode = useCallback((code: string) => { void take(code); }, [take]);
  const { videoRef, status, errorMessage, startCamera, resume, canSwitch, switching, switchCamera } = useQrScanner(onDecode, true);
  resumeRef.current = resume;
  useEffect(() => { void startCamera(); }, [startCamera]);

  const idle = cameraWords(status, errorMessage ?? null, isNative());

  const cancel = async (id: string) => {
    const row = rows?.find((r) => r.id === id);
    setBusy(id);
    try {
      await libraryApi.cancel(id);
      setAsking(null);
      toast(row ? `${row.student.name}’s visit cancelled. Nothing counted.` : "Visit cancelled. Nothing counted.", "ok");
      reload();
    } catch (e) {
      toast(errText(e), "bad");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="page scroll">
      <div className="page-head">
        <div><h1>Library desk</h1></div>
      </div>
      <div className="lib-desk">
        <section className="lib-cam-card" aria-label="Scan library cards">
          <div className={`lib-cam${shown ? ` f-${shown.tone}` : ""}`}>
            <video ref={videoRef} playsInline muted autoPlay data-live={status === "active"} />
            {status === "active" ? <span className="lib-frame" aria-hidden="true" key={shown?.at} />
              : (
                <span className="lib-idle">
                  {idle.text}
                  {idle.retry && (
                    <button type="button" className="btn sm" onClick={() => void startCamera()}>Try again</button>
                  )}
                </span>
              )}
            <CameraSwitch over status={status} canSwitch={canSwitch} switching={switching} onSwitch={() => void switchCamera()} />
          </div>
          <ScanStrip shown={shown} />
          <p className="lib-rule">First scan: in. Next scan, five minutes or more later: out.</p>
        </section>
        <section className="lib-now" aria-labelledby="lib-now-h">
          <h2 id="lib-now-h">In the library now{rows && rows.length > 0 && <span className="lib-count">{rows.length}</span>}</h2>
          {rows === null ? <p className="lib-empty">Loading…</p> : (
            <InsideList rows={rows} now={now} asking={asking} busy={busy} onAsk={setAsking} onCancel={(id) => void cancel(id)}
              name={(s) => <Person kind="student" id={s.id}>{s.name}</Person>} />
          )}
        </section>
      </div>
    </div>
  );
}
