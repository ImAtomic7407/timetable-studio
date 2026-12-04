import { useState } from "react";
import { parseDate } from "@core";
import { answerProblem, askBy, inputKind, isBirthDate } from "./requests";
import { AnswerInput } from "./StudentRequests";
import { CollegeName, Crest } from "./parts";
import type { FieldRequest, StudentApi } from "./studentApi";

/**
 * Questions the office needs answered before the app opens, one at a time, with
 * nothing else on the screen: no tabs, no pages. After the last answer the app goes on to Today.
 * The date of birth, once saved, is also handed to `onBirthDateGiven` as "YYYY-MM-DD".
 */
export function MustAnswer({ api, queue, today, onAnswered, onSignOut, onBirthDateGiven }: {
  api: StudentApi; queue: FieldRequest[]; today: string;
  onAnswered: (r: FieldRequest) => void; onSignOut: () => void; onBirthDateGiven?: (date: string) => void;
}) {
  const r = queue[0];
  const [v, setV] = useState<string | string[]>(r && inputKind(r) === "choices" ? [] : "");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!r) return null;
  const total = queue.length;
  const save = async () => {
    const bad = answerProblem(r, v, today);
    setMsg(bad);
    if (bad || busy) return;
    setBusy(true);
    try {
      await api.answerRequest(r.id, v);
      if (isBirthDate(r) && typeof v === "string") {
        const day = parseDate(v);
        if (day) onBirthDateGiven?.(day);
      }
      setV(""); setBusy(false);
      onAnswered(r);
    } catch (e) { setMsg(e instanceof Error ? e.message : "Could not save that"); setBusy(false); }
  };
  return (
    <div className="sapp s-must">
      <header className="s-top">
        <span className="s-band" aria-hidden="true" />
        <Crest />
        <div className="s-brand"><CollegeName compact={false} /><small>Student</small></div>
      </header>
      <main className="sapp-main">
        <section className="s-card s-must-card" aria-labelledby="must-h">
          <p className="s-meta">{total > 1 ? `1 of ${total} questions from the office` : "A question from the office"}</p>
          <h1 id="must-h">{r.field.label}</h1>
          <form onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate>
            {r.note && <p className="s-req-note">{r.note}</p>}
            <AnswerInput r={r} value={v} onChange={(x) => { setV(x); setMsg(null); }} disabled={busy} nativeDate />
            {isBirthDate(r) && <p className="s-hint">You can give this once. If it is wrong, the office can correct it.</p>}
            {askBy(r.until) && <p className="s-meta">{askBy(r.until)}</p>}
            {msg && <p className="s-error" role="alert">{msg}</p>}
            <div className="s-must-foot">
              <button type="submit" className="s-btn" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
              <button type="button" className="s-btn quiet" onClick={onSignOut} disabled={busy}>Sign out</button>
            </div>
          </form>
        </section>
      </main>
    </div>
  );
}
