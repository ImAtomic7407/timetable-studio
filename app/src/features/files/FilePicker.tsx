import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { FILE_ACCEPT, FILE_KINDS, MAX_CAPTION, MAX_FILE_BYTES, MAX_FILES_PER_POST, kindOf } from "@core";
import { isNative } from "../../native/platform";
import { openDrive } from "./driveLink";
import {
  addPicked, badgeOf, badgeTone, fromWords, removePicked, renamePicked, setCaption, setPreview, sizeText, splitName,
  type Picked, type PickedFrom,
} from "./picked";
import { makePreview } from "./preview";
import "./files.css";

/**
 * The files for one post: choose or drop them, give each a caption, take one away. Pictures get a small
 * copy made here (the server only checks it); if that fails the row shows its badge and the post goes
 * on. On a phone there is one Add files button; on a computer a drop area, and Google Drive when the
 * college has set it up. Rules are in `picked.ts`.
 */

/** A phone or tablet held by touch gets the single button; a computer with a mouse gets the drop area. */
export function usesAddButton(): boolean {
  if (isNative()) return true;
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(hover: none) and (pointer: coarse)").matches;
}

const MB = Math.round(MAX_FILE_BYTES / 1024 / 1024);
const acceptedCount = (list: Picked[]) => list.filter((p) => !p.refusal).length;

/** A picture's small copy drawn from its blob, freed when the row goes; the kind badge when there is none. */
function Thumb({ p }: { p: Picked }) {
  const [url, setUrl] = useState<string | null>(null);
  const blob = p.preview;
  useEffect(() => {
    if (!blob) { setUrl(null); return; }
    const made = URL.createObjectURL(blob);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [blob]);
  if (url) return <img className="fp-thumb" src={url} alt="" />;
  return <span className={`fp-thumb fp-badge fp-k-${badgeTone(p.kind)}`} aria-hidden="true">{badgeOf(p.kind)}</span>;
}

/**
 * The name box shown in place of a row's name: only the part before the ending can be typed, the
 * ending (the file's type) sits fixed after it. Enter or leaving the box keeps it; Esc puts it back.
 * `onDone(null)` = nothing changed.
 */
export function RenameField({ name, onDone }: { name: string; onDone: (base: string | null) => void }) {
  const { base, ext } = splitName(name);
  const [text, setText] = useState(base);
  const done = useRef(false);
  const finish = (v: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(v);
  };
  return (
    <span className="fp-rename-box">
      <input
        className="fp-rename-in" type="text" autoFocus value={text} maxLength={200}
        aria-label={`New name for ${name}`} enterKeyHint="done"
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); finish(text); }
          else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(null); }
        }}
        onBlur={() => finish(text)}
      />
      {ext && <span className="fp-ext" aria-hidden="true">{`.${ext}`}</span>}
    </span>
  );
}

export function FilePicker({ value, onChange, needOne, driveEnabled }: {
  value: Picked[];
  onChange: (next: Picked[]) => void;
  needOne: boolean;
  driveEnabled: boolean;
}) {
  const [button] = useState(usesAddButton);
  const [over, setOver] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  // The newest list, so a small copy that finishes later lands on the right rows.
  const latest = useRef(value);
  latest.current = value;
  const send = useRef(onChange);
  send.current = onChange;
  const drives = useRef<Array<() => void>>([]);

  const add = useCallback((files: File[], from: PickedFrom) => {
    if (files.length === 0) return;
    const before = new Set(latest.current.map((p) => p.key));
    const next = addPicked(latest.current, files, from);
    latest.current = next;
    send.current(next);
    for (const row of next) {
      if (before.has(row.key) || row.refusal || !row.file) continue;
      if (!FILE_KINDS[kindOf(row.name) ?? ""]?.picture) continue;
      const key = row.key;
      void makePreview(row.file).then((blob) => {
        if (!blob) return; // no small copy: the badge shows, the post still goes
        latest.current = setPreview(latest.current, key, blob);
        send.current(latest.current);
      });
    }
  }, []);

  useEffect(() => () => { for (const stop of drives.current) stop(); drives.current = []; }, []);

  const chosen = (list: FileList | null) => {
    add(list ? Array.from(list) : [], button ? "phone" : "computer");
    if (input.current) input.current.value = ""; // the same file can be chosen again
  };
  const dropped = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    add(Array.from(e.dataTransfer?.files ?? []), "computer");
  };
  const fromDrive = () => { drives.current.push(openDrive((files) => add(files, "drive"))); };

  const full = acceptedCount(value) >= MAX_FILES_PER_POST;
  const picker = (
    <input ref={input} type="file" multiple accept={FILE_ACCEPT} hidden onChange={(e) => chosen(e.target.files)} />
  );

  return (
    <div className="fp">
      {!full && (button ? (
        <div className="fp-add">
          {picker}
          <button type="button" className="tb primary" onClick={() => input.current?.click()}>Add files</button>
          <small>{`Up to ${MAX_FILES_PER_POST} files, ${MB} MB each`}</small>
        </div>
      ) : (
        <div
          className={`fp-drop${over ? " over" : ""}`}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={dropped}
        >
          {picker}
          <strong>Drop files here or choose them</strong>
          <small>{`PDF, Word, Excel, PowerPoint, pictures, text. Up to ${MAX_FILES_PER_POST} files, ${MB} MB each`}</small>
          <div className="fp-btns">
            <button type="button" className="tb" onClick={() => input.current?.click()}>Choose files</button>
            {driveEnabled && <button type="button" className="tb" onClick={fromDrive}>Google Drive</button>}
          </div>
        </div>
      ))}

      {value.length > 0 && (
        <div className="fp-files">
          <div className="fp-head">
            <span>Files</span>
            <span className="fp-count" aria-live="polite">{`${acceptedCount(value)} of ${MAX_FILES_PER_POST}`}</span>
          </div>
          <ul className="fp-list">
            {value.map((p) => (
              <li key={p.key} className={`fp-row${p.refusal ? " fp-refused" : ""}`}>
                <Thumb p={p} />
                <div className="fp-main">
                  {renaming === p.key
                    ? (
                      <RenameField
                        name={p.name}
                        onDone={(base) => {
                          setRenaming(null);
                          if (base !== null) onChange(renamePicked(value, p.key, base));
                        }}
                      />
                    )
                    : <span className="fp-name">{p.name}</span>}
                  <span className="fp-meta">
                    <span>{sizeText(p.sizeBytes)}</span>
                    <span className={`fp-src${p.from === "drive" ? " fp-drive" : ""}`}>{fromWords(p.from)}</span>
                  </span>
                </div>
                <div className="fp-acts">
                  <button type="button" className="fp-icon fp-rename" aria-label={`Rename ${p.name}`} title="Rename" onClick={() => setRenaming(p.key)}>
                    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
                      <path d="M11.3 2.3a1.5 1.5 0 0 1 2.1 0l.3.3a1.5 1.5 0 0 1 0 2.1L6 12.4 2.5 13.5l1.1-3.5z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
                    </svg>
                  </button>
                  <button type="button" className="fp-icon fp-remove" aria-label={`Remove ${p.name}`} title="Remove" onClick={() => onChange(removePicked(value, p.key))}>
                    <span aria-hidden="true">&times;</span>
                  </button>
                </div>
                {p.refusal
                  ? <p className="fp-why" role="alert">{p.refusal}</p>
                  : (
                    <input
                      className="fp-cap" type="text" placeholder="Caption (optional)" maxLength={MAX_CAPTION}
                      aria-label={`Caption for ${p.name}`} value={p.caption}
                      onChange={(e) => onChange(setCaption(value, p.key, e.target.value))}
                    />
                  )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {needOne && value.length === 0 && <small className="fp-need">At least one file is needed</small>}
    </div>
  );
}
