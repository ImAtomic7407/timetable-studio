import { useCallback, useEffect, useState } from "react";
import { useStore } from "../../store/store";
import { useLive } from "../../data/api/live";
import { Modal } from "../../ui/Modal";
import { listStudentFields, type StudentField } from "../../data/api/studentFields";
import { FieldModal } from "../students/FieldModal";
import { PagedEnd } from "../admin/PagedEnd";
import { usePaged } from "../admin/usePaged";
import { MAX_NOTE, answersReachable, answeredText, askableFields, emptyRequest, missingRows, percent, requestApi, requestPowers, requestProblem, statusOf,
  type OfficeRequest, type Progress, type RequestDraft } from "./requests";
import { audienceText, addDays, isoDay, shortDay, UNTIL_DAYS, type Targets } from "./noticeBoard";
import { WhoSees } from "./NoticeBoardPage";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** "Ask students for information": the office asks for one student field; each student answers on their first page. */
export function RequestsPanel({ targets }: { targets: Targets | null }) {
  const { toast, serverKeys, allowedRoutes, setRoute } = useStore();
  const power = requestPowers(serverKeys);
  const seesAnswers = (r: { field: { private: boolean } }) => answersReachable(r.field, power.seePrivate, allowedRoutes);
  const [list, setList] = useState<OfficeRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [watching, setWatching] = useState<OfficeRequest | null>(null);
  const [closing, setClosing] = useState<OfficeRequest | null>(null);
  const load = useCallback(async () => {
    try { setList(await requestApi.list()); setError(null); } catch (e) { setError(errText(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useLive(["field-requests"], () => { void load(); });
  const today = isoDay(new Date());

  return (
    <section className="requests" aria-labelledby="req-h">
      <div className="section-head">
        <h2 id="req-h">Ask students for information</h2>
        <div className="rest">
          {power.ask && <button className="btn" disabled={!targets} onClick={() => setAsking(true)}>Ask for information</button>}
        </div>
      </div>
      <p className="muted">Pick a detail you need, such as a guardian's phone number. Each student sees it on their first page and fills it in themselves.</p>
      {error && <div className="note bad" role="alert">{error}</div>}
      {list && list.length === 0 && <p className="muted">No requests yet.</p>}
      {list && list.length > 0 && (
        <div className="table-wrap">
          <table className="data stacked request-table">
            <thead><tr><th>Asking for</th><th>Who is asked</th><th>Last day</th><th>Answered</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.id}>
                  <td className="name wrap">{r.field.label}{r.field.private && <span className="pill quiet">Private</span>}<MustPill mandatory={r.mandatory} /><span className="sub">{r.note}</span></td>
                  <td className="wrap" data-label="Who is asked">{audienceText(r)}</td>
                  <td data-label="Last day">{statusOf(r) === "Open" ? (r.until ? shortDay(r.until) : "None") : <span className="pill quiet">{statusOf(r)}</span>}</td>
                  <td data-label="Answered">
                    <span className="num">{answeredText(r)}</span>
                    {r.answered !== null && <progress className="req-bar" max={100} value={percent(r.answered, r.asked)} aria-label={`${percent(r.answered, r.asked)} percent answered`} />}
                  </td>
                  <td className="actions"><div className="row-actions">
                    {r.answered !== null && <button className="btn sm" onClick={() => setWatching(r)}>Who has answered</button>}
                    {seesAnswers(r) && <button className="btn sm" onClick={() => setRoute("students", { field: r.field.id })}>See answers</button>}
                    {r.open && power.ask && <button className="btn sm danger" onClick={() => setClosing(r)}>Close</button>}
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {asking && targets && (
        <AskModal targets={targets} today={today} makeField={power.makeField} seePrivate={power.seePrivate} toast={toast} onClose={() => setAsking(false)}
          onSent={() => { setAsking(false); void load(); toast("Students are being asked.", "ok"); }} />
      )}
      {watching && <ProgressModal request={watching} onClose={() => setWatching(null)} />}
      {closing && <CloseModal request={closing} onClose={() => setClosing(null)} onClosed={() => { setClosing(null); void load(); toast(`No longer asking for ${closing.field.label}.`, "ok"); }} />}
    </section>
  );
}

/** "Ask" lets a student answer when they like; "Must answer" holds the app until they have. */
export function AskKind({ mandatory, onChange, disabled }: { mandatory: boolean; onChange: (mandatory: boolean) => void; disabled?: boolean }) {
  return (
    <fieldset className="field" disabled={disabled}>
      <legend>How students are asked</legend>
      <label><input type="radio" name="ask-kind" value="ask" checked={!mandatory} onChange={() => onChange(false)} /> Ask <small>(shown on their first page)</small></label>
      <label><input type="radio" name="ask-kind" value="must" checked={mandatory} onChange={() => onChange(true)} /> Must answer <small>(the app stays closed until they answer)</small></label>
    </fieldset>
  );
}
/** Shown beside a request in the list when students must answer it. */
export function MustPill({ mandatory }: { mandatory?: boolean }) {
  return mandatory ? <span className="pill">Must answer</span> : null;
}

function AskModal({ targets, today, makeField, seePrivate, toast, onClose, onSent }: {
  targets: Targets; today: string; makeField: boolean; seePrivate: boolean;
  toast: (t: string, tone?: "ok" | "bad" | "info") => void; onClose: () => void; onSent: () => void;
}) {
  const [fields, setFields] = useState<StudentField[] | null>(null);
  const [fieldsError, setFieldsError] = useState<string | null>(null);
  const [d, setD] = useState<RequestDraft>(emptyRequest);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const loadFields = useCallback(async (pick?: (all: StudentField[]) => string) => {
    try {
      const all = await listStudentFields();
      setFields(all); setFieldsError(null);
      if (pick) setD((cur) => ({ ...cur, fieldId: pick(all) }));
    } catch { setFields([]); setFieldsError("Your role cannot see the student fields, so there is nothing to pick from."); }
  }, []);
  useEffect(() => { void loadFields(); }, [loadFields]);
  const options = fields ? askableFields(fields, seePrivate) : [];
  const problem = requestProblem(d, today);
  const send = async () => {
    if (problem || busy) return;
    setBusy(true); setErr(null);
    try { await requestApi.create(d); onSent(); } catch (x) { setErr(errText(x)); setBusy(false); }
  };
  const known = new Set((fields ?? []).map((f) => f.id));
  return (
    <>
      <Modal title="Ask students for information" subtitle="Each student answers on their first page. Their answers go into the student's record."
        onClose={onClose}
        footer={<>
          <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>Cancel</button>
          <button type="submit" form="request-form" className="btn primary" disabled={!!problem || busy}>{busy ? "Sending…" : "Ask students"}</button>
        </>}>
        <form id="request-form" className="field-form" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          {err && <div className="note bad" role="alert">{err}</div>}
          {fieldsError && <div className="note" role="status">{fieldsError}</div>}
          <label className="field"><span>Ask for</span>
            <select required disabled={busy || !fields} value={d.fieldId} onChange={(e) => setD({ ...d, fieldId: e.target.value })}>
              <option value="">{fields ? "Pick a detail" : "Loading…"}</option>
              {options.map((f) => <option key={f.id} value={f.id}>{f.label}{f.private ? " (private)" : ""}</option>)}
            </select>
            {makeField && <small>Not there? <button type="button" className="btn sm" disabled={busy} onClick={() => setAdding(true)}>Make a new detail</button></small>}
          </label>
          <label className="field"><span>Why you need it</span>
            <textarea rows={3} maxLength={MAX_NOTE} disabled={busy} value={d.note} placeholder="Needed for the scholarship list"
              onChange={(e) => setD({ ...d, note: e.target.value })} />
            <small>Students read this above the box they fill in.</small></label>
          <WhoSees draft={{ title: "", body: "", until: d.until, everyone: d.everyone, streamIds: d.streamIds, classIds: d.classIds, people: [] }} targets={targets} disabled={busy}
            onChange={(n) => setD({ ...d, everyone: n.everyone, streamIds: n.streamIds, classIds: n.classIds })} />
          <AskKind mandatory={d.mandatory} disabled={busy} onChange={(mandatory) => setD({ ...d, mandatory })} />
          <label className="field notice-until"><span>Last day to answer</span>
            <input type="date" disabled={busy} value={d.until} min={today} max={addDays(today, UNTIL_DAYS)} onChange={(e) => setD({ ...d, until: e.target.value })} />
            <small>Optional. Left empty, it stays open until you close it.</small></label>
          {d.note && problem && <p className="muted" role="status">{problem}</p>}
        </form>
      </Modal>
      {adding && fields && (
        <FieldModal fields={fields} toast={toast} onClose={() => setAdding(false)}
          onSaved={() => { setAdding(false); void loadFields((all) => all.find((f) => !known.has(f.id))?.id ?? ""); }} />
      )}
    </>
  );
}

function ProgressModal({ request, onClose }: { request: OfficeRequest; onClose: () => void }) {
  const [p, setP] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { requestApi.progress(request.id).then(setP, (e) => setError(errText(e))); }, [request.id]);
  const missing = usePaged<ReturnType<typeof missingRows>[number]>(async (after) => {
    if (after === "") return [];
    const r = await requestApi.missing(request.id, after);
    return missingRows(request.id, r.rows, r.next);
  }, [request.id]);
  return (
    <Modal title={request.field.label} subtitle={`${request.note} · ${answeredText(request)}`} onClose={onClose}
      footer={<button type="button" className="btn" onClick={onClose}>Done</button>}>
      {error && <div className="note bad" role="alert">{error}</div>}
      {p && (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Class</th><th>Answered</th></tr></thead>
            <tbody>{p.byClass.map((c) => <tr key={c.classId}><td className="name">{c.className}</td><td className="num">{c.answered} of {c.asked}</td></tr>)}</tbody>
          </table>
        </div>
      )}
      <h3 className="req-sub">Not answered yet</h3>
      {missing.items.length > 0 && (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Name</th><th>Roll no.</th><th>Class</th></tr></thead>
            <tbody>{missing.items.map((r) => <tr key={r.id}><td className="name">{r.name}</td><td className="num">{r.rollNo}</td><td>{r.className}</td></tr>)}</tbody>
          </table>
        </div>
      )}
      <PagedEnd list={missing} nothing="Everyone asked has answered." />
    </Modal>
  );
}

function CloseModal({ request, onClose, onClosed }: { request: OfficeRequest; onClose: () => void; onClosed: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const go = async () => {
    setBusy(true); setErr(null);
    try { await requestApi.close(request.id); onClosed(); } catch (x) { setErr(errText(x)); setBusy(false); }
  };
  return (
    <Modal title="Stop asking?" subtitle={`${request.field.label} · ${audienceText(request)}`} onClose={onClose}
      footer={<>
        <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>Keep asking</button>
        <button type="button" className="btn danger" disabled={busy} onClick={() => void go()}>{busy ? "Closing…" : "Close request"}</button>
      </>}>
      {err && <div className="note bad" role="alert">{err}</div>}
      <p>Students stop seeing it. Answers already given stay in their records.</p>
    </Modal>
  );
}

