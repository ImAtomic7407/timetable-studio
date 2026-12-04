import { useEffect, useState } from "react";
import { useStore } from "../../store/store";
import { useLive } from "../../data/api/live";
import { isBackendDomain } from "../../data/domains/registry";
import { Modal } from "../../ui/Modal";
import { stamp, stampFull } from "../admin/auditText";
import { PagedEnd } from "../admin/PagedEnd";
import { StaleLine } from "../admin/StaleLine";
import { PAGE, usePaged } from "../admin/usePaged";
import { RequestsPanel } from "./RequestsPanel";
import { ToBox } from "./ToBox";
import {
  MAX_BODY, MAX_TITLE, NOTICE_DAYS, UNTIL_DAYS, addDays, audienceText, classesByStream, draftOf, draftProblem, emptyDraft, isoDay,
  lastDay, noticeApi, shortDay, showing, toggleClass, toggleStream, type Draft, type Notice, type Targets,
} from "./noticeBoard";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const cut = (s: string, n = 110) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/**
 * The office's notice board: notices to the whole college, a stream or a class,
 * shown on each student's first page. Teachers' notices for their own classes are
 * listed too; the office can take one down, but only its teacher can change it.
 */
export function NoticeBoardPage() {
  return isBackendDomain("users") ? <ServerNotices /> : (
    <div className="page scroll">
      <div className="page-head">
        <div>
          <h1>Notice board</h1>
          <p className="lede">Sign in on the college server to see this.</p>
        </div>
      </div>
    </div>
  );
}

function ServerNotices() {
  const { toast } = useStore();
  const [targets, setTargets] = useState<Targets | null>(null);
  const [editing, setEditing] = useState<Notice | "new" | null>(null);
  const [removing, setRemoving] = useState<Notice | null>(null);
  const [stale, setStale] = useState(false);
  const today = isoDay(new Date());
  const list = usePaged<Notice>((before) => noticeApi.list(PAGE, before), []);
  useLive(["class-board"], () => setStale(true));
  useEffect(() => { noticeApi.targets().then(setTargets, () => setTargets({ streams: [], classes: [] })); }, []);

  return (
    <div className="page scroll">
      <div className="page-head">
        <div>
          <h1>Notice board</h1>
        </div>
        <div className="page-head-tools">
          <button className="btn primary" disabled={!targets} onClick={() => setEditing("new")}>New notice</button>
        </div>
      </div>
      {stale && <StaleLine what="The notice board" onReload={() => { setStale(false); list.reload(); }} />}
      <NoticeTable items={list.items} today={today} onChange={setEditing} onRemove={setRemoving} />
      <PagedEnd list={list} nothing="No notices yet. Post one and it shows on every chosen student's first page." />
      <RequestsPanel targets={targets} />
      {editing && targets && (
        <NoticeModal notice={editing === "new" ? null : editing} targets={targets} today={today} onClose={() => setEditing(null)}
          onSaved={(n, isNew) => {
            setEditing(null);
            if (isNew) list.reload(); else list.replace({ ...n, cursor: (editing as Notice).cursor });
            toast(isNew ? `Posted for ${audienceText(n)}.` : "Notice changed.", "ok");
          }} />
      )}
      {removing && (
        <RemoveModal notice={removing} onClose={() => setRemoving(null)}
          onRemoved={() => { list.remove(removing.id); setRemoving(null); toast(`“${removing.title}” is off the board.`, "ok"); }} />
      )}
    </div>
  );
}

export function NoticeTable({ items, today, onChange, onRemove }: {
  items: Notice[]; today: string; onChange: (n: Notice) => void; onRemove: (n: Notice) => void;
}) {
  if (!items.length) return null;
  return (
    <div className="table-wrap">
      <table className="data stacked notice-table">
        <thead><tr><th>Notice</th><th>For</th><th>From</th><th>On the board</th><th>Posted</th><th><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>
          {items.map((n) => {
            const up = showing(n, today);
            return (
              <tr key={n.id}>
                <td className="name wrap" data-ui-skip>{n.title}{n.body && <span className="sub">{cut(n.body)}</span>}</td>
                <td className="wrap" data-label="For">{audienceText(n)}</td>
                <td data-label="From">{n.authorName}{n.byTeacher && <span className="sub">Teacher, for their class</span>}</td>
                <td data-label="On the board">
                  {up ? <>until {shortDay(lastDay(n))}{!n.until && <span className="sub">{NOTICE_DAYS} days from posting</span>}</>
                    : <span className="pill quiet">Taken down {shortDay(lastDay(n))}</span>}
                </td>
                <td><time className="stamp" dateTime={n.createdAt} title={stampFull(n.createdAt)}>{stamp(n.createdAt)}</time></td>
                <td className="actions">
                  <div className="row-actions">
                    {!n.byTeacher && <button className="btn sm" onClick={() => onChange(n)}>Change</button>}
                    <button className="btn sm danger" onClick={() => onRemove(n)}>Remove</button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function WhoSees({ draft, targets, onChange, disabled }: { draft: Draft; targets: Targets; onChange: (d: Draft) => void; disabled?: boolean }) {
  const groups = classesByStream(targets);
  return (
    <fieldset className="form-group notice-who">
      <legend>Who sees it</legend>
      <div className="chips">
        <button type="button" className="chip" aria-pressed={draft.everyone} disabled={disabled}
          onClick={() => onChange({ ...draft, everyone: !draft.everyone })}>Everyone</button>
      </div>
      {groups.map(({ stream, classes }) => {
        const whole = draft.everyone || draft.streamIds.includes(stream.id);
        return (
          <div key={stream.id} className="notice-stream">
            <div className="chips">
              <button type="button" className="chip" aria-pressed={whole} disabled={disabled || draft.everyone}
                onClick={() => onChange(toggleStream(draft, stream.id, targets))}>All of {stream.name}</button>
              {classes.map((c) => (
                <button key={c.id} type="button" className="chip" aria-pressed={whole || draft.classIds.includes(c.id)} disabled={disabled || whole}
                  onClick={() => onChange(toggleClass(draft, c.id))}>{c.name}</button>
              ))}
            </div>
          </div>
        );
      })}
      {!groups.length && <p className="muted">No classes on the published timetable yet, so only “Everyone” can be chosen.</p>}
    </fieldset>
  );
}

function NoticeModal({ notice, targets, today, onClose, onSaved }: {
  notice: Notice | null; targets: Targets; today: string; onClose: () => void; onSaved: (n: Notice, isNew: boolean) => void;
}) {
  const [d, setD] = useState<Draft>(() => (notice ? draftOf(notice) : emptyDraft()));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const problem = draftProblem(d, today, notice?.until ?? null);
  const save = async () => {
    if (problem || busy) return;
    setBusy(true); setErr(null);
    try { onSaved(notice ? await noticeApi.change(notice.id, d) : await noticeApi.post(d), !notice); }
    catch (x) { setErr(errText(x)); setBusy(false); }
  };
  const touched = !!(d.title || d.body);
  return (
    <Modal title={notice ? "Change the notice" : "New notice"}
      subtitle="It shows on the first page of every student it is for, newest first."
      onClose={onClose}
      footer={<>
        <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="submit" form="notice-form" className="btn primary" disabled={!!problem || busy}>{busy ? "Saving…" : notice ? "Save" : "Post notice"}</button>
      </>}>
      <form id="notice-form" className="field-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {err && <div className="note bad" role="alert">{err}</div>}
        <label className="field"><span>Heading</span>
          <input required maxLength={MAX_TITLE} autoFocus={!notice} disabled={busy} value={d.title} placeholder="College closed on Friday"
            onChange={(e) => setD({ ...d, title: e.target.value })} /></label>
        <label className="field"><span>Notice</span>
          <textarea rows={5} maxLength={MAX_BODY} disabled={busy} value={d.body} onChange={(e) => setD({ ...d, body: e.target.value })} />
          <small>Optional. Students see the first lines and can open the rest.</small></label>
        <ToBox draft={d} targets={targets} onChange={setD} disabled={busy} />
        <label className="field notice-until"><span>Show until</span>
          <input type="date" disabled={busy} value={d.until} min={today} max={addDays(today, UNTIL_DAYS)} onChange={(e) => setD({ ...d, until: e.target.value })} />
          <small>Optional. Left empty, it stays up for {NOTICE_DAYS} days from posting.</small></label>
        {touched && problem && <p className="muted" role="status">{problem}</p>}
      </form>
    </Modal>
  );
}

function RemoveModal({ notice, onClose, onRemoved }: { notice: Notice; onClose: () => void; onRemoved: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const go = async () => {
    setBusy(true); setErr(null);
    try { await noticeApi.remove(notice.id); onRemoved(); }
    catch (x) { setErr(errText(x)); setBusy(false); }
  };
  return (
    <Modal title="Remove this notice?" subtitle={`“${notice.title}” · for ${audienceText(notice)}`} onClose={onClose}
      footer={<>
        <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>Keep it</button>
        <button type="button" className="btn danger" disabled={busy} onClick={() => void go()}>{busy ? "Removing…" : "Remove"}</button>
      </>}>
      {err && <div className="note bad" role="alert">{err}</div>}
      <p>Students stop seeing it at once.{notice.byTeacher ? ` ${notice.authorName} posted it for their class; they can post it again.` : ""} The audit log keeps a record.</p>
    </Modal>
  );
}
