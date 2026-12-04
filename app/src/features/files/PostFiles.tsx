import { badgeOf, badgeTone, sizeText } from "./picked";
import type { FileOut } from "./types";

/** The viewable kinds: PDFs and pictures open in the browser, the rest are saved. */
const viewable = (f: FileOut) => /^(application\/pdf|image\/)/.test(f.mimeType);

/**
 * The files already on a post, for the teacher's own rows: name, size, caption, and View / Download for
 * each. `busy` is "view:<id>" or "save:<id>" while one is being fetched. Students see `FileList` instead.
 */
export function PostFiles({ files, busy, onOpen }: { files: FileOut[]; busy: string | null; onOpen: (f: FileOut, inline: boolean) => void }) {
  if (files.length === 0) return null;
  return (
    <ul className="fp-posted">
      {files.map((f) => (
        <li key={f.id} className="fp-posted-row">
          <span className={`fp-badge fp-k-${badgeTone(f.kind)}`} aria-hidden="true">{badgeOf(f.kind)}</span>
          <span className="fp-posted-main">
            <span className="fp-name">{f.name}</span>
            <span className="fp-meta">{sizeText(f.sizeBytes)}</span>
            {f.caption && <span className="fp-posted-cap">{f.caption}</span>}
          </span>
          <span className="mat-btns">
            {viewable(f) && <button type="button" className="tb sm" disabled={!!busy} onClick={() => onOpen(f, true)}>{busy === `view:${f.id}` ? "Opening…" : "View"}</button>}
            <button type="button" className="tb sm" disabled={!!busy} onClick={() => onOpen(f, false)}>{busy === `save:${f.id}` ? "Preparing…" : "Download"}</button>
          </span>
        </li>
      ))}
    </ul>
  );
}
