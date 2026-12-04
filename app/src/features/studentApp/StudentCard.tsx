import { useEffect, useRef, useState } from "react";
import { useBackClose } from "../../native";
import { QrCode } from "../../ui/QrCode";
import { initials } from "./portal";
import type { StudentApi, StudentHome } from "./studentApi";

/** The student's own photo as a picture address, or null (none added, still loading, or staff viewing). */
export function usePhoto(api: StudentApi, has: boolean): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!has) { setUrl(null); return; }
    let made: string | null = null;
    let on = true;
    api.photo().then((b) => { if (on && b) { made = URL.createObjectURL(b); setUrl(made); } }, () => { /* initials stay */ });
    return () => { on = false; if (made) URL.revokeObjectURL(made); };
  }, [api, has]);
  return url;
}

export function Face({ name, src, size = "md" }: { name: string; src: string | null; size?: "md" | "lg" }) {
  return src
    ? <img className={`s-face ${size}`} src={src} alt="" decoding="async" />
    : <span className={`s-face ${size}`} aria-hidden="true">{initials(name)}</span>;
}

/** The signed code, fetched once. A failure is said plainly and never shows a stale code. */
function useCode(api: StudentApi, off: boolean) {
  const [code, setCode] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (off) return;
    let on = true;
    api.card().then((c) => { if (on) setCode(c.code); }, (e) => { if (on) setErr(e instanceof Error ? e.message : "Could not load your card"); });
    return () => { on = false; };
  }, [api, off]);
  return { code, err };
}

/**
 * The student's card: who they are and the one QR that marks attendance and signs them in.
 * The code is never fetched, drawn or described while staff are viewing as the student.
 * With `details`, the card also lists the details the office chose for it (`me.fields`, Home).
 */
export function StudentCard({ home, api, viewing, details = false }: { home: StudentHome; api: StudentApi; viewing: boolean; details?: boolean }) {
  const { me } = home;
  const photo = usePhoto(api, me.hasPhoto && !viewing);
  const { code, err } = useCode(api, viewing);
  const big = useRef<HTMLDialogElement>(null);
  const [shown, setShown] = useState(false);
  useBackClose(shown, () => setShown(false));
  useEffect(() => { const d = big.current; if (d) { if (shown && !d.open) d.showModal(); if (!shown && d.open) d.close(); } }, [shown]);
  return (
    <article className="s-idcard" aria-label="Student card">
      <header className="s-idcard-head"><b>Student card</b></header>
      <div className="s-idcard-body">
        <div className="s-idcard-who">
          <Face name={me.name} src={photo} size="lg" />
          <div>
            <h2>{me.name}</h2>
            <b className="s-idcard-roll">{me.rollNo}</b>
            <span>{me.className}</span>
          </div>
        </div>
        {details && me.fields.length > 0 && (
          <dl className="s-idcard-facts">
            {me.fields.map((x) => <div key={x.label}><dt>{x.label}</dt><dd>{x.value}</dd></div>)}
          </dl>
        )}
        {viewing
          ? <p className="s-meta">The card is not shown while viewing as a student.</p>
          : code
            ? (
              <button type="button" className="s-qr" onClick={() => setShown(true)} aria-label="Show the card code bigger">
                <QrCode payload={code} fluid title="Your card code" />
              </button>
            )
            : err ? <p className="s-error" role="alert">{err}</p> : <p className="s-meta">Loading your card…</p>}
        {code && <p className="s-meta">Show this when a teacher takes attendance. Turn the screen brightness up if their phone cannot read it.</p>}
      </div>
      {code && (
        <dialog ref={big} className="s-qr-big" aria-label="Your card code" onClose={() => setShown(false)}
          onClick={(e) => { if (e.target === e.currentTarget) setShown(false); }}>
          <QrCode payload={code} fluid title="Your card code" />
          <button type="button" className="s-btn" onClick={() => setShown(false)}>Close</button>
        </dialog>
      )}
    </article>
  );
}
