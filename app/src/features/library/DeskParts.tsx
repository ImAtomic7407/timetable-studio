import type { ReactNode } from "react";
import { clockOf, elapsed, type DeskStudent, type Inside, type ScanTone } from "./library";

// The desk's list and strip, apart from the camera so they can be checked without one.

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

export type Shown = { tone: ScanTone; title: string; body: string; photo: string | null; name?: string };

/** The last scan, under the camera. Read out to a screen reader as it changes. */
export function ScanStrip({ shown }: { shown: Shown | null }) {
  return (
    <div className="lib-strip-wrap" aria-live="polite" aria-atomic="true">
      {shown && (
        <div className={`lib-strip t-${shown.tone}`}>
          <span className={`lib-face${shown.tone === "bad" ? " bad" : ""}`} aria-hidden="true">
            {shown.photo ? <img src={shown.photo} alt="" /> : shown.tone === "bad" ? "!" : initials(shown.name ?? "")}
          </span>
          <span className="lib-strip-text">
            <b>{shown.title}</b>
            <span>{shown.body}</span>
          </span>
        </div>
      )}
    </div>
  );
}

/** Everyone in the library now, with the time so far and a Cancel that asks once. */
export function InsideList({ rows, now, asking, busy, onAsk, onCancel, name }: {
  rows: Inside[];
  now: Date;
  /** The visit whose Cancel is waiting for a yes. */
  asking: string | null;
  busy: string | null;
  onAsk: (id: string | null) => void;
  onCancel: (id: string) => void;
  name?: (s: DeskStudent) => ReactNode;
}) {
  if (rows.length === 0) return <p className="lib-empty">Nobody is in the library.</p>;
  return (
    <ul className="lib-inside">
      {rows.map((r) => (
        <li key={r.id} className={`lib-row${asking === r.id ? " asking" : ""}`}>
          <span className="lib-who">
            <b>{name ? name(r.student) : r.student.name}</b>
            <small>{r.student.rollNo} · {r.student.className}</small>
          </span>
          <span className="lib-so-far">
            <b>{elapsed(r.inAt, now)}</b>
            <small>since {clockOf(r.inAt)}</small>
          </span>
          {asking === r.id ? (
            <span className="lib-ask" role="group" aria-label={`Cancel ${r.student.name}'s visit`}>
              <span>Not counted at all?</span>
              <button type="button" className="btn sm danger" disabled={busy === r.id} onClick={() => onCancel(r.id)}>Yes, cancel</button>
              <button type="button" className="btn sm" disabled={busy === r.id} onClick={() => onAsk(null)}>Keep</button>
            </span>
          ) : (
            <button type="button" className="btn sm ghost" onClick={() => onAsk(r.id)}>Cancel visit</button>
          )}
        </li>
      ))}
    </ul>
  );
}
