import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { ApiError } from "../../data/api/apiClient";
import { exact, lookup, saveBody, scopePlace, squeeze, type Index, type Scope, type UiApp } from "./match";
import { removeChange, saveChange } from "./api";

export type Target = {
  app: UiApp; place: string; /** The words as built. */ original: string;
  /** Where the click was; no point = centred (from the Words page). */
  at?: { x: number; y: number };
};

/**
 * The small box for one line of words. It holds the words as built, a field for the
 * words now, where the change applies, and Hide / Save / Put back. It never draws markup:
 * everything here is plain text. `data-ui-skip` keeps the text layer off it.
 */
export function WordBox({ target, index, onClose, onChanged }: {
  target: Target; index: Index | null; onClose: () => void; onChanged: () => Promise<void> | void;
}) {
  const id = useId();
  const original = squeeze(target.original);
  const applied = lookup(index, target.app, target.place, original);
  const [scope, setScope] = useState<Scope>(applied?.place === "*" ? "every" : "page");
  const [text, setText] = useState(applied && !applied.hidden && applied.text !== null ? applied.text : original);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);

  const place = scopePlace(scope, target.place);
  const existing = exact(index, target.app, place, original);

  useEffect(() => {
    const d = box.current;
    if (d && !d.open) d.show();
    field.current?.focus();
    field.current?.select();
  }, []);

  // Beside the line that was clicked, kept on screen; the middle when there was no click.
  useLayoutEffect(() => {
    const d = box.current;
    if (!d) return;
    const w = d.offsetWidth, h = d.offsetHeight, vw = window.innerWidth, vh = window.innerHeight;
    const at = target.at;
    const left = at ? Math.min(Math.max(8, at.x - 24), Math.max(8, vw - w - 8)) : Math.max(8, (vw - w) / 2);
    let top = at ? at.y + 18 : Math.max(8, (vh - h) / 2);
    if (at && top + h > vh - 8) top = Math.max(8, at.y - h - 18);
    d.style.left = `${left}px`;
    d.style.top = `${top}px`;
  }, [target.at]);

  const fail = async (e: unknown) => {
    if (e instanceof ApiError && e.status === 409) {
      setMsg("Someone changed this line just now. Check the words and save again.");
      await onChanged();
    } else setMsg(e instanceof Error ? e.message : "Could not save.");
  };

  const run = async (job: () => Promise<unknown>) => {
    setBusy(true); setMsg("");
    try { await job(); await onChanged(); onClose(); } catch (e) { await fail(e); } finally { setBusy(false); }
  };

  const save = () => {
    const words = text.replace(/\s+/g, " ").trim();
    if (!words) { setMsg("Write the new words, or choose Hide."); return; }
    if (words === original && !existing) { setMsg("Change the words first."); return; }
    if (words === original && existing) { void run(() => removeChange(existing.id)); return; }
    void run(() => saveChange(saveBody({ app: target.app, place, original, text: words, hidden: false, existing })));
  };
  const hide = () => void run(() => saveChange(saveBody({ app: target.app, place, original, text: "", hidden: true, existing })));
  const putBack = () => { if (existing) void run(() => removeChange(existing.id)); };

  return (
    <dialog ref={box} className="wd-box" data-ui-skip data-ui-studio aria-labelledby={`${id}-t`}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        <h2 id={`${id}-t`} className="wd-h">Change these words</h2>
        <p className="wd-built"><span className="muted">As built</span><br />{original}</p>
        <label className="wd-label" htmlFor={`${id}-f`}>Words now</label>
        <input id={`${id}-f`} ref={field} className="input" type="text" maxLength={300} value={text}
          onChange={(e) => setText(e.target.value)} autoComplete="off" />
        <fieldset className="wd-scope">
          <legend className="wd-label">Where</legend>
          <label><input type="radio" name={`${id}-s`} checked={scope === "page"} onChange={() => setScope("page")} /> This page</label>
          <label><input type="radio" name={`${id}-s`} checked={scope === "every"} onChange={() => setScope("every")} /> Every page</label>
        </fieldset>
        {msg && <p className="wd-err" role="alert">{msg}</p>}
        <div className="wd-btns">
          <button type="submit" className="btn primary" disabled={busy}>Save</button>
          <button type="button" className="btn" disabled={busy} onClick={hide}>Hide</button>
          {existing && <button type="button" className="btn" disabled={busy} onClick={putBack}>Put back</button>}
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </dialog>
  );
}
