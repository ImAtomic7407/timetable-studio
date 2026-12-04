import { useState } from "react";
import { useStore } from "../../store/store";
import { ApiError, apiRequest } from "../../data/api/apiClient";
import { isBackendDomain } from "../../data/domains/registry";
import { useLive } from "../../data/api/live";
import { Modal } from "../../ui/Modal";
import { Tabs, tabIds } from "../../ui/Tabs";
import { actionLabel, AUDIT_FILTERS, describe, stamp, stampFull, type AuditRow } from "./auditText";
import { CHANGE_AREAS, KEEP_DAYS, undoPromise, undoState, type ChangeRow } from "./historyText";
import { PagedEnd } from "./PagedEnd";
import { StaleLine } from "./StaleLine";
import { PAGE, usePaged } from "./usePaged";

/**
 * The history, kept by the server so it is still here after a restart. Shown a
 * page at a time: the next page arrives as the end of the list comes into view.
 * On the server there is a second tab, Changes: what was changed in students,
 * accounts, roles and drafts, each undoable for 30 days.
 */
export function AuditPage() {
  return isBackendDomain("users") ? <ServerAudit /> : <LocalAudit />;
}

type View = "done" | "changes";

function ServerAudit() {
  const [view, setView] = useState<View>("done");
  return (
    <div className="page scroll">
      <div className="page-head">
        <div>
          <h1>Audit log</h1>
          <p className="lede">{view === "done" ? "Everything done, newest first." : `Undo works for ${KEEP_DAYS} days.`}</p>
        </div>
      </div>
      <Tabs id="audit" label="Show" value={view} onChange={setView}
            tabs={[{ key: "done", text: "Everything done" }, { key: "changes", text: "Changes" }]} />
      <section role="tabpanel" id={tabIds("audit", view).panel} aria-labelledby={tabIds("audit", view).tab}>
        {view === "done" ? <DoneList /> : <ChangesList />}
      </section>
    </div>
  );
}

function DoneList() {
  const [filter, setFilter] = useState("");
  const list = usePaged<AuditRow>((before) => {
    const q = new URLSearchParams({ limit: String(PAGE) });
    if (filter) q.set("action", filter);
    if (before) q.set("before", before);
    return apiRequest<AuditRow[]>(`/api/audit?${q}`);
  }, [filter]);

  return (
    <>
      <div className="filter-bar chips" role="group" aria-label="Show">
        {AUDIT_FILTERS.map((f) => (
          <button key={f.key} className="chip" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>{f.label}</button>
        ))}
      </div>
      <div className="table-wrap">
        <table className="data stacked audit-table">
          <thead><tr><th>When</th><th>Who</th><th>What</th><th>Detail</th></tr></thead>
          <tbody>
            {list.items.map((a) => (
              <tr key={a.id}>
                <td><time className="stamp" dateTime={a.createdAt} title={stampFull(a.createdAt)}>{stamp(a.createdAt)}</time></td>
                <td className="name">{a.actorName ?? (a.actorUserId ? "Removed account" : "Not signed in")}</td>
                <td title={a.action}>{actionLabel(a.action)}</td>
                <td className="wrap">{describe(a.action, a.detail)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <PagedEnd list={list} nothing="Nothing here yet." />
    </>
  );
}

/**
 * The change history. A new change elsewhere refreshes the first page in place;
 * further down the list it waits for a tap, so the reader's place is kept.
 */
function ChangesList() {
  const { toast } = useStore();
  const [area, setArea] = useState("");
  const [stale, setStale] = useState(false);
  const [asking, setAsking] = useState<ChangeRow | null>(null);
  const list = usePaged<ChangeRow>((before) => {
    const q = new URLSearchParams({ limit: String(PAGE) });
    if (area) q.set("area", area);
    if (before) q.set("before", before);
    return apiRequest<ChangeRow[]>(`/api/history?${q}`);
  }, [area]);
  const fresh = () => { setStale(false); list.reload(); };
  useLive(["history", "students", "users", "timetables"], () => (list.items.length <= PAGE ? fresh() : setStale(true)));

  return (
    <>
      <div className="filter-bar chips" role="group" aria-label="Show changes to">
        {CHANGE_AREAS.map((a) => (
          <button key={a.key} className="chip" aria-pressed={area === a.key} onClick={() => setArea(a.key)}>{a.label}</button>
        ))}
      </div>
      {stale && <StaleLine what="The changes" onReload={fresh} />}
      <div className="table-wrap">
        <table className="data stacked changes-table">
          <thead><tr><th>When</th><th>Who</th><th>What</th><th><span className="sr-only">Undo</span></th></tr></thead>
          <tbody>
            {list.items.map((c) => {
              const u = undoState(c);
              return (
                <tr key={c.id}>
                  <td><time className="stamp" dateTime={c.at} title={stampFull(c.at)}>{stamp(c.at)}</time></td>
                  <td className="name">{c.actorName ?? "Removed account"}</td>
                  <td className="wrap">{c.summary}</td>
                  <td className="change-undo">
                    {u.kind === "undo"
                      ? <button className="btn sm" onClick={() => setAsking(c)}>Undo</button>
                      : <span className="muted" title={u.title}>{u.text}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <PagedEnd list={list} nothing={area ? `No changes here in the last ${KEEP_DAYS} days.` : `No changes in the last ${KEEP_DAYS} days.`} />
      {asking && (
        <UndoModal change={asking} onClose={() => setAsking(null)}
                   onDone={(summary) => { setAsking(null); toast(`Undone: ${summary}`, "ok"); fresh(); }} />
      )}
    </>
  );
}

/** Asks once before an undo; a refusal from the server is shown here, in its own words. */
function UndoModal({ change, onClose, onDone }: { change: ChangeRow; onClose: () => void; onDone: (summary: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setRefused(null);
    try {
      await apiRequest(`/api/history/${change.id}/undo`, { method: "POST" });
      onDone(change.summary);
    } catch (e) {
      setRefused(e instanceof ApiError ? e.message : "The server could not be reached. Nothing was changed.");
      setBusy(false);
    }
  };
  return (
    <Modal title="Undo this change?" subtitle={`${change.actorName ?? "Removed account"} · ${stampFull(change.at)}`} onClose={onClose}
           footer={
             <>
               <button className="btn ghost" onClick={onClose}>{refused ? "Close" : "Keep it"}</button>
               {!refused && <button className="btn primary" disabled={busy} onClick={() => void run()}>{busy ? "Undoing…" : "Undo"}</button>}
             </>
           }>
      <p className="undo-what">{change.summary}</p>
      <p className="muted">{undoPromise(change)}</p>
      {refused && <div className="note bad" role="alert">{refused}</div>}
    </Modal>
  );
}

/** The browser-only version, for the demo that has no server. */
function LocalAudit() {
  const { snap } = useStore();
  if (!snap) return null;
  return (
    <div className="page scroll">
      <div className="page-head">
        <div>
          <h1>Audit log</h1>
          <p className="lede">Changes in this demo. Lost on reload.</p>
        </div>
      </div>
      <div className="table-wrap">
        <table className="data stacked audit-table">
          <thead><tr><th>When</th><th>Who</th><th>What</th><th>Detail</th></tr></thead>
          <tbody>
            {snap.audit.map((a) => (
              <tr key={a.id}>
                <td><time className="stamp" dateTime={new Date(a.at).toISOString()} title={stampFull(new Date(a.at).toISOString())}>{stamp(new Date(a.at).toISOString())}</time></td>
                <td className="name">{a.actor}{a.onBehalfOf && <span className="sub">as {a.onBehalfOf}</span>}</td>
                <td>{a.action}</td>
                <td className="wrap">{a.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
