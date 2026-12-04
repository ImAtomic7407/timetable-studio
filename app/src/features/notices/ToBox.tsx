import { useEffect, useId, useRef, useState } from "react";
import { addPick, picksOf, removePick, suggestions, type Suggestion } from "./audience";
import { noticeApi, type Draft, type FoundPeople, type Targets } from "./noticeBoard";

/** Wait after the last key before asking the server for names. */
const FIND_WAIT_MS = 220;
const MIN_LETTERS = 2;

/**
 * The notice's To line: chosen names as chips, and a typing box that offers all
 * students, streams, classes, and students or teachers found by name or roll no.
 */
export function ToBox({ draft, targets, onChange, disabled, find = noticeApi.people }: {
  draft: Draft; targets: Targets; onChange: (d: Draft) => void; disabled?: boolean; find?: (q: string) => Promise<FoundPeople>;
}) {
  const id = useId();
  const inputId = `${id}-to`;
  const listId = `${id}-list`;
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<FoundPeople | null>(null);
  const [looking, setLooking] = useState(false);
  const [at, setAt] = useState(-1);

  const q = text.trim();
  useEffect(() => {
    if (q.length < MIN_LETTERS) { setFound(null); setLooking(false); return; }
    let live = true;
    setLooking(true);
    const t = setTimeout(() => {
      find(q).then((f) => { if (live) { setFound(f); setLooking(false); } }, () => { if (live) { setFound(null); setLooking(false); } });
    }, FIND_WAIT_MS);
    return () => { live = false; clearTimeout(t); };
  }, [q, find]);

  const picks = picksOf(draft, targets);
  const hits = open ? suggestions(text, draft, targets, q.length >= MIN_LETTERS ? found : null) : [];
  useEffect(() => { setAt(hits.length ? 0 : -1); }, [hits.length, text]);

  const add = (h: Suggestion | undefined) => {
    if (!h) return;
    onChange(addPick(draft, h, targets));
    setText("");
    input.current?.focus();
  };
  const optId = (i: number) => `${listId}-${i}`;
  const status = looking ? "Looking…" : open && q && !hits.length ? `No one else found for “${q}”.` : "";

  return (
    <div className="form-group to-box">
      <label htmlFor={inputId}>To</label>
      <div className="to-field" data-disabled={disabled || undefined} onClick={() => input.current?.focus()}>
        {picks.length > 0 && (
          <ul className="to-picks" aria-label="Chosen">
            {picks.map((p) => (
              <li key={`${p.kind}:${p.id}`} className="chip primary">
                <span data-ui-skip={p.kind === "student" || p.kind === "teacher" || undefined}>{p.name}</span>
                <button type="button" aria-label={`Remove ${p.name}`} disabled={disabled}
                  onClick={(e) => { e.stopPropagation(); onChange(removePick(draft, p)); input.current?.focus(); }}>×</button>
              </li>
            ))}
          </ul>
        )}
        <input ref={input} id={inputId} type="text" inputMode="search" autoComplete="off" spellCheck={false} disabled={disabled}
          role="combobox" aria-expanded={hits.length > 0} aria-controls={listId} aria-autocomplete="list"
          aria-activedescendant={at >= 0 && hits.length ? optId(at) : undefined}
          placeholder={picks.length ? "Add more" : "All students, a class, a student or a teacher"}
          value={text}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onChange={(e) => { setText(e.target.value); setOpen(true); }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && hits.length) { e.preventDefault(); add(hits[at]); return; }
            if (e.key === "Escape" && hits.length) { e.preventDefault(); e.stopPropagation(); setOpen(false); return; }
            if (e.key === "Backspace" && !text && picks.length) { onChange(removePick(draft, picks[picks.length - 1])); return; }
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setOpen(true);
              if (hits.length) setAt((a) => (a + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length);
            }
          }} />
      </div>
      {hits.length > 0 && (
        <ul id={listId} role="listbox" aria-label="Suggestions" className="to-list">
          {hits.map((h, i) => (
            <li key={`${h.kind}:${h.id}`} id={optId(i)} role="option" aria-selected={i === at} className="to-hit"
              // Keep focus in the box so the list does not close before the click lands.
              onPointerDown={(e) => e.preventDefault()}
              onPointerMove={() => { if (i !== at) setAt(i); }}
              onClick={() => add(h)}>
              <span className="to-name" data-ui-skip={h.kind === "student" || h.kind === "teacher" || undefined}>{h.name}</span>
              <span className="to-hint">{h.hint}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="sr-only" role="status">{status}</p>
      <small>Type a name, roll no., class or stream. Teachers get it as a notification.</small>
    </div>
  );
}
