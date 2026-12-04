import { useEffect, useRef } from "react";
import "./files.css";
import type { FileOut } from "./types";
import { swipeStep, viewerKey } from "./viewer";
import { useBackClose } from "../../native/back";

/**
 * One picture of a post shown large, with its caption. Left and right arrows (or a swipe) go to the other
 * pictures of the same post, Esc or the cross closes it. `src` gives the picture's address, or null while it
 * is still coming. `onSave` (when given) adds a Save button for the picture shown; the phone's Back closes it.
 */
export function PictureViewer({ pictures, index, src, onIndex, onClose, onSave }: {
  pictures: FileOut[]; index: number; src: (id: string) => string | null; onIndex: (i: number) => void; onClose: () => void;
  onSave?: (f: FileOut) => void;
}) {
  const pic = pictures[index];
  const url = pic ? src(pic.id) : null;
  const closeRef = useRef<HTMLButtonElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const live = useRef({ index, count: pictures.length, onIndex, onClose });
  live.current = { index, count: pictures.length, onIndex, onClose };
  useBackClose(true, onClose);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      const { index: i, count, onIndex: go, onClose: close } = live.current;
      const r = viewerKey(e.key, i, count);
      if (!r) return;
      e.preventDefault();
      if ("close" in r) close(); else go(r.go);
    };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); before?.focus?.(); };
  }, []);

  if (!pic) return null;
  return (
    <div className="pv" role="dialog" aria-modal="true" aria-label="Picture">
      <div className="pv-top">
        <span className="pv-count">{`${index + 1} of ${pictures.length}`}</span>
        {onSave && (
          <button type="button" className="pv-save" aria-label={`Save ${pic.name}`} title="Save" onClick={() => onSave(pic)}>
            <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M8 2.5v8M4.5 7.5 8 11l3.5-3.5M3 13.5h10" /></svg>
          </button>
        )}
        <button type="button" ref={closeRef} className="pv-close" aria-label="Close" onClick={onClose}>&times;</button>
      </div>
      <div
        className="pv-stage"
        onTouchStart={(e) => { const t = e.touches[0]; start.current = t ? { x: t.clientX, y: t.clientY } : null; }}
        onTouchEnd={(e) => {
          const s = start.current; const t = e.changedTouches[0];
          start.current = null;
          if (!s || !t) return;
          const to = swipeStep(t.clientX - s.x, t.clientY - s.y, index, pictures.length);
          if (to !== index) onIndex(to);
        }}
      >
        <button type="button" className="pv-nav" aria-label="Previous picture" disabled={index === 0} onClick={() => onIndex(index - 1)}>&lsaquo;</button>
        {url
          ? <img className="pv-img" src={url} alt={pic.caption || pic.name} draggable={false} />
          : <p className="pv-wait" role="status">Opening&hellip;</p>}
        <button type="button" className="pv-nav" aria-label="Next picture" disabled={index >= pictures.length - 1} onClick={() => onIndex(index + 1)}>&rsaquo;</button>
      </div>
      <div className="pv-foot">
        {pic.caption && <p className="pv-cap" data-ui-skip>{pic.caption}</p>}
        <p className="pv-name" data-ui-skip>{pic.name}</p>
      </div>
    </div>
  );
}
