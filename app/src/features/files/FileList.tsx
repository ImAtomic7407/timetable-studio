import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./files.css";
import type { FileOut } from "./types";
import { badgeOf, badgeTone, sizeText } from "./picked";
import { PictureViewer } from "./PictureViewer";

/** Which copy of a picture: the small one shown in the list, or the whole picture. */
export type FileCopy = "preview" | "full";

/** Pictures a browser can draw itself; anything else (a phone's HEIC, say) is saved, not shown. */
const DRAWN = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
/** The pictures of a post the viewer can step through, in the teacher's order. */
export const pictureStack = (files: FileOut[]): FileOut[] => files.filter((f) => DRAWN.has(f.mimeType));
const opensInPage = (f: FileOut) => f.mimeType === "application/pdf" || f.mimeType.startsWith("image/");

/** A badge standing where a picture would be. */
function Badge({ f, wait }: { f: FileOut; wait?: boolean }) {
  return <span className={`fp-thumb fp-badge fp-k-${badgeTone(f.kind)}${wait ? " fl-wait" : ""}`} aria-hidden="true">{badgeOf(f.kind)}</span>;
}

/** One picture with a small copy: loaded only when it comes near the screen. */
function Shot({ f, url, ensure, onOpen }: { f: FileOut; url: string | null; ensure?: (id: string, copy: FileCopy) => void; onOpen: () => void }) {
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (!ensure || url) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") { ensure(f.id, "preview"); return; }
    const watch = new IntersectionObserver((seen) => {
      if (seen.some((s) => s.isIntersecting)) { ensure(f.id, "preview"); watch.disconnect(); }
    }, { rootMargin: "240px" });
    watch.observe(el);
    return () => watch.disconnect();
  }, [f.id, url, ensure]);
  return (
    <li ref={ref} className="fl-shot">
      <button type="button" className="fl-shot-btn" onClick={onOpen} aria-label={`Open ${f.name}`}>
        {url
          ? <img src={url} alt={f.caption || f.name} loading="lazy" decoding="async" draggable={false} />
          : <Badge f={f} wait />}
      </button>
      {f.caption && <small className="fl-cap" data-ui-skip>{f.caption}</small>}
    </li>
  );
}

/**
 * The files of one post as a student reads them: pictures that have a small copy as a row of previews, every
 * other file as a line with its kind, name, size and caption. `urlFor` gives a copy's address, or null while it
 * is still coming (it is only ever asked for a preview when the file has one); `ensure` starts fetching it;
 * `onOpen` opens or (with `save`) saves a file. Tapping a picture opens the viewer over this post's pictures.
 */
export function FileList({ files, urlFor, ensure, onOpen }: {
  files: FileOut[];
  urlFor: (id: string, copy: FileCopy) => string | null;
  ensure?: (id: string, copy: FileCopy) => void;
  onOpen: (f: FileOut, save?: boolean) => void;
}) {
  const stack = pictureStack(files);
  const [at, setAt] = useState<number | null>(null);
  const open = (f: FileOut) => {
    const i = stack.findIndex((p) => p.id === f.id);
    if (i >= 0) setAt(i); else onOpen(f);
  };
  // The picture on show and the one next to it are fetched as the viewer moves.
  useEffect(() => {
    if (at === null || !ensure) return;
    for (const i of [at, at + 1]) if (stack[i]) ensure(stack[i].id, "full");
  }, [at, ensure]); // `stack` only changes with the files

  if (!files.length) return null;
  const shots = files.filter((f) => f.hasPreview && f.mimeType.startsWith("image/"));
  const lines = files.filter((f) => !shots.includes(f));
  return (
    <div className="fl">
      {shots.length > 0 && (
        <ul className="fl-shots">
          {shots.map((f) => <Shot key={f.id} f={f} url={urlFor(f.id, "preview")} ensure={ensure} onOpen={() => open(f)} />)}
        </ul>
      )}
      {lines.length > 0 && (
        <ul className="fl-lines">
          {lines.map((f) => (
            <li key={f.id} className="fl-line">
              <button type="button" className="fl-main" onClick={() => open(f)} title={opensInPage(f) ? "Open" : "Save"}>
                <Badge f={f} />
                <span className="fl-text">
                  <b data-ui-skip>{f.name}</b>
                  {f.caption && <em data-ui-skip>{f.caption}</em>}
                  <small>{sizeText(f.sizeBytes)}</small>
                </span>
              </button>
              {opensInPage(f) && (
                <button type="button" className="fl-save" aria-label={`Save ${f.name}`} title="Save" onClick={() => onOpen(f, true)}>
                  <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M8 2.5v8M4.5 7.5 8 11l3.5-3.5M3 13.5h10" /></svg>
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {at !== null && stack[at] && (
        // Over the whole page, not inside the scrolling box it was opened from.
        createPortal(
          <PictureViewer pictures={stack} index={at} src={(id) => urlFor(id, "full")} onIndex={setAt} onClose={() => setAt(null)} onSave={(f) => onOpen(f, true)} />,
          document.body,
        )
      )}
    </div>
  );
}
