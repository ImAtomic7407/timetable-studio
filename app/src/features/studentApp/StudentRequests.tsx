import { useCallback, useEffect, useState } from "react";
import { useLive } from "../../data/api/live";
import { answerProblem, askBy, hintFor, inputKind, sortRequests } from "./requests";
import type { FieldRequest, StudentApi } from "./studentApi";

/** The box for one requested field, by kind. Typed text is only checked on Save, never changed under the hand. */
export function AnswerInput({ r, value, onChange, disabled, nativeDate }: { r: FieldRequest; value: string | string[]; onChange: (v: string | string[]) => void; disabled?: boolean; nativeDate?: boolean }) {
  const kind = inputKind(r);
  const id = `req-${r.id}`;
  const live = r.field.options.filter((o) => !o.archived);
  const text = Array.isArray(value) ? value.join(", ") : value;
  const hint = hintFor(r);
  const label = <span className="s-lbl">{r.field.label}</span>;
  if (kind === "choices") {
    const held = new Set(Array.isArray(value) ? value : []);
    return (
      <fieldset className="s-field" disabled={disabled}>
        <legend>{r.field.label}</legend>
        {live.map((o) => (
          <label key={o.id} className="s-check">
            <input type="checkbox" checked={held.has(o.id)} onChange={(e) => onChange(e.target.checked ? [...held, o.id] : [...held].filter((x) => x !== o.id))} />
            {o.label}
          </label>
        ))}
        {hint && <p className="s-hint">{hint}</p>}
      </fieldset>
    );
  }
  if (kind === "choice" || kind === "yesno") {
    const opts = kind === "yesno" ? [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] : live;
    return (
      <label className="s-field" htmlFor={id}>{label}
        <select id={id} disabled={disabled} value={Array.isArray(value) ? value[0] ?? "" : value} onChange={(e) => onChange(kind === "yesno" ? e.target.value : e.target.value ? [e.target.value] : [])}>
          <option value="">Choose one</option>
          {opts.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
        {hint && <p className="s-hint">{hint}</p>}
      </label>
    );
  }
  if (kind === "lines") {
    return (
      <label className="s-field" htmlFor={id}>{label}
        <textarea id={id} rows={3} disabled={disabled} value={text} onChange={(e) => onChange(e.target.value)} />
        {hint && <p className="s-hint">{hint}</p>}
      </label>
    );
  }
  const mode = kind === "number" ? "decimal" : kind === "date" ? "numeric" : kind === "phone" ? "tel" : kind === "email" ? "email" : "text";
  return (
    <label className="s-field" htmlFor={id}>{label}
      <input id={id} autoComplete="off" disabled={disabled} inputMode={mode} type={kind === "email" ? "email" : kind === "phone" ? "tel" : kind === "date" && nativeDate ? "date" : "text"}
        value={text} onChange={(e) => onChange(e.target.value)} />
      {hint && <p className="s-hint">{hint}</p>}
    </label>
  );
}

function Row({ r, api, done, today }: { r: FieldRequest; api: StudentApi; done: () => void; today: string }) {
  const [v, setV] = useState<string | string[]>(inputKind(r) === "choices" ? [] : "");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const bad = answerProblem(r, v, today);
    setMsg(bad);
    if (bad || busy) return;
    setBusy(true);
    try { await api.answerRequest(r.id, v); done(); }
    catch (e) { setMsg(e instanceof Error ? e.message : "Could not save that"); setBusy(false); }
  };
  return (
    <li className="s-req">
      <form onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate>
        {r.note && <p className="s-req-note">{r.note}</p>}
        <AnswerInput r={r} value={v} onChange={(x) => { setV(x); setMsg(null); }} disabled={busy} />
        <div className="s-req-foot">
          <span className="s-meta">{askBy(r.until)}</span>
          <button type="submit" className="s-btn quiet sm" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>
        {msg && <p className="s-error" role="alert">{msg}</p>}
      </form>
    </li>
  );
}

/**
 * What the office has asked this student for: one box each. Shown on Home and above the notices.
 * Staff viewing as the student see only how many are waiting, never the questions' answers.
 */
export function StudentRequests({ api, today, count, viewing, onChanged }: { api: StudentApi; today: string; count: number; viewing: boolean; onChanged: () => void }) {
  const [list, setList] = useState<FieldRequest[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setList(sortRequests((await api.requests()).requests)); setErr(null); }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not load your requests"); }
  }, [api]);
  useEffect(() => { if (!viewing) void load(); }, [load, viewing]);
  useLive(["field-requests"], () => { if (!viewing) void load(); });
  if (viewing) return count ? <p className="s-meta">{count} {count === 1 ? "request" : "requests"} from the office still waiting for an answer.</p> : null;
  if (err) return <p className="s-error" role="alert">{err}</p>;
  if (!list?.length) return null;
  return (
    <ul className="s-reqs">
      {list.map((r) => <Row key={r.id} r={r} api={api} today={today} done={() => { void load(); onChanged(); }} />)}
    </ul>
  );
}
