import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiRequest, apiStream, SessionExpiredError } from "../../data/api/apiClient";

/**
 * The live system log — the developer's view of everything the server does.
 * Entries arrive over a stream (newest at the top); a request id opens that
 * one request as a tree: the request, the functions it ran, and the database
 * reads and writes each of those made. Field reference: backend/LOGGING.md.
 */

type Level = "debug" | "info" | "warn" | "error";
type Entry = {
  seq: number; t: string; lvl: Level; ev: string; msg: string; boot: string;
  req?: string; span?: string; parent?: string; user?: string; uid?: string; role?: string; actor?: string;
  area?: string; fn?: string; model?: string; op?: string; ms?: number; status?: number;
  data?: unknown; err?: { name: string; message: string; code?: string; status?: number; stack?: string };
};

const KEEP = 3000;
const RANK: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const VIEWS = [
  { key: "info", label: "Requests and problems", min: RANK.info },
  { key: "warn", label: "Problems only", min: RANK.warn },
  { key: "debug", label: "Everything", min: RANK.debug },
] as const;
type ViewKey = (typeof VIEWS)[number]["key"];

type Link = "connecting" | "live" | "retrying" | "denied";

const time = (iso: string) => {
  const d = new Date(iso);
  return `${d.toLocaleTimeString([], { hour12: false })}.${String(d.getMilliseconds()).padStart(3, "0")}`;
};

/** Which line of the request tree an entry sits on. */
function depths(entries: Entry[]) {
  const bySpan = new Map<string, number>();
  return entries.map((e) => {
    const d = e.parent ? (bySpan.get(e.parent) ?? 1) + 1 : e.span ? 1 : 0;
    if (e.span && !bySpan.has(e.span)) bySpan.set(e.span, d);
    return d;
  });
}

export function LogsPage() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [link, setLink] = useState<Link>("connecting");
  const [problem, setProblem] = useState<string | null>(null);
  const [view, setView] = useState<ViewKey>("info");
  const [search, setSearch] = useState("");
  const [person, setPerson] = useState("");
  const [paused, setPaused] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [trace, setTrace] = useState<{ id: string; entries: Entry[] } | null>(null);

  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const held = useRef<Entry[]>([]);

  // One stream for the page's life; reconnects on its own, picking up after the last entry seen.
  useEffect(() => {
    const stop = new AbortController();
    let lastSeq = 0;
    let boot = "";
    let queue: Entry[] = [];
    let frame = 0;

    const flush = () => {
      frame = 0;
      const batch = queue;
      queue = [];
      if (pausedRef.current) {
        held.current = [...held.current, ...batch].slice(-KEEP);
        return;
      }
      setEntries((prev) => [...prev, ...batch].slice(-KEEP));
    };

    const run = async () => {
      while (!stop.signal.aborted) {
        try {
          await apiStream(`/api/logs/stream?after=${lastSeq}`, (event, data) => {
            if (event === "hello") {
              const next = (JSON.parse(data) as { boot: string }).boot;
              // A new server run numbers its entries from 1 again.
              if (boot && next !== boot) lastSeq = 0;
              boot = next;
              setLink("live");
              setProblem(null);
              return;
            }
            const e = JSON.parse(data) as Entry;
            if (e.seq <= lastSeq) return;
            lastSeq = e.seq;
            queue.push(e);
            if (!frame) frame = requestAnimationFrame(flush);
          }, stop.signal);
        } catch (err) {
          if (stop.signal.aborted) return;
          if (err instanceof SessionExpiredError) { setLink("denied"); setProblem(err.message); return; }
          const status = (err as { status?: number }).status;
          if (status === 403) { setLink("denied"); setProblem("Only the developer account can see the system log."); return; }
          setProblem(err instanceof Error ? err.message : String(err));
        }
        if (stop.signal.aborted) return;
        setLink("retrying");
        await new Promise((r) => setTimeout(r, 2000));
      }
    };
    void run();
    return () => {
      stop.abort();
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  const resume = useCallback(() => {
    setPaused(false);
    const batch = held.current;
    held.current = [];
    setEntries((prev) => [...prev, ...batch].slice(-KEEP));
  }, []);

  const openTrace = useCallback(async (id: string) => {
    setTrace({ id, entries: [] });
    try {
      const res = await apiRequest<{ entries: Entry[] }>(`/api/logs?req=${encodeURIComponent(id)}`);
      setTrace({ id, entries: res.entries });
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const people = useMemo(() => [...new Set(entries.map((e) => e.user).filter(Boolean) as string[])].sort(), [entries]);

  const shown = useMemo(() => {
    const min = VIEWS.find((v) => v.key === view)!.min;
    const q = search.trim().toLowerCase();
    const out: Entry[] = [];
    for (let i = entries.length - 1; i >= 0 && out.length < 800; i--) {
      const e = entries[i];
      if (RANK[e.lvl] < min) continue;
      if (person && e.user !== person && e.actor !== person) continue;
      if (q && !`${e.msg} ${e.req ?? ""} ${e.user ?? ""} ${e.area ?? ""} ${e.fn ?? ""} ${e.model ?? ""} ${e.ev}`.toLowerCase().includes(q)) continue;
      out.push(e);
    }
    return out;
  }, [entries, view, search, person]);

  const counts = useMemo(() => {
    let warn = 0, error = 0;
    for (const e of entries) {
      if (e.lvl === "warn") warn++;
      else if (e.lvl === "error") error++;
    }
    return { warn, error };
  }, [entries]);

  const traceDepths = useMemo(() => (trace ? depths(trace.entries) : []), [trace]);

  return (
    <div className="page scroll logs">
      <h1>System log</h1>
      <p className="lede">
        Everything the server does, as it happens: each request, the steps it ran and the data it read or changed.
        Only the developer account sees this page. Passwords, sign-in tokens and card codes are never recorded.
      </p>

      <div className="logs-bar">
        <span className={`logs-link ${link}`} role="status">
          <i aria-hidden />
          {link === "live" ? (paused ? "Paused" : "Live") : link === "retrying" ? "Reconnecting…" : link === "denied" ? "Not available" : "Connecting…"}
        </span>
        <span className="muted mono">{entries.length} entries</span>
        {counts.error > 0 && <span className="pill logs-lvl error">{counts.error} errors</span>}
        {counts.warn > 0 && <span className="pill logs-lvl warn">{counts.warn} warnings</span>}
        <span className="logs-spacer" />
        {paused
          ? <button className="btn sm primary" onClick={resume}>Resume{held.current.length ? ` (${held.current.length} new)` : ""}</button>
          : <button className="btn sm" onClick={() => setPaused(true)}>Pause</button>}
        <button className="btn sm ghost" onClick={() => { setEntries([]); held.current = []; setOpen(null); }}>Clear view</button>
      </div>

      {problem && <p className="logs-problem" role="alert">{problem}</p>}

      <div className="logs-filters">
        <div className="logs-views" role="group" aria-label="What to show">
          {VIEWS.map((v) => (
            <button key={v.key} className="chip" aria-pressed={view === v.key} onClick={() => setView(v.key)}>{v.label}</button>
          ))}
        </div>
        <input
          className="input logs-search" type="search" placeholder="Search: text, request id, table, function…"
          value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search the log"
        />
        <select className="input logs-person" value={person} onChange={(e) => setPerson(e.target.value)} aria-label="Person">
          <option value="">Everyone</option>
          {people.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      </div>

      {trace && (
        <section className="logs-trace" aria-label={`Request ${trace.id}`}>
          <header>
            <div>
              <strong>Request <span className="mono">{trace.id}</span></strong>
              <span className="muted"> — every step, in order; each line sits under the step that started it</span>
            </div>
            <button className="btn sm" onClick={() => setTrace(null)}>Close</button>
          </header>
          {trace.entries.length === 0
            ? <p className="muted">Loading…</p>
            : (
              <ol className="logs-tree">
                {trace.entries.map((e, i) => (
                  <li key={e.seq + e.boot} style={{ paddingLeft: `${traceDepths[i] * 18}px` }}>
                    <span className="mono muted">{time(e.t)}</span>
                    <span className={`pill logs-lvl ${e.lvl}`}>{e.lvl}</span>
                    <span className="logs-msg">{e.msg}</span>
                    {e.data !== undefined && (e.ev === "db" || e.ev === "fn.call") && (
                      <code className="logs-inline">{JSON.stringify(e.data)}</code>
                    )}
                    {e.err && <code className="logs-inline bad">{e.err.name}: {e.err.message}</code>}
                  </li>
                ))}
              </ol>
            )}
        </section>
      )}

      <div className="table-wrap">
        <table className="data logs-table">
          <thead>
            <tr><th>Time</th><th>Level</th><th>Who</th><th>What happened</th><th>Took</th><th>Request</th></tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <tr><td colSpan={6} className="muted logs-empty">
                {entries.length ? "Nothing matches these filters." : "Waiting for the first entry…"}
              </td></tr>
            )}
            {shown.map((e) => {
              const key = e.boot + e.seq;
              const isOpen = open === e.seq;
              return (
                <Fragment key={key}>
                  <tr className={`logs-row ${e.lvl}${isOpen ? " open" : ""}`} onClick={() => setOpen(isOpen ? null : e.seq)}>
                    <td className="mono muted">{time(e.t)}</td>
                    <td><span className={`pill logs-lvl ${e.lvl}`}>{e.lvl}</span></td>
                    <td className="name">
                      {e.user ?? <span className="muted">—</span>}
                      {e.actor && <span className="muted"> (by {e.actor.slice(0, 8)})</span>}
                    </td>
                    <td className="logs-msg">{e.msg}</td>
                    <td className="mono muted">{e.ms !== undefined ? `${e.ms} ms` : ""}</td>
                    <td>
                      {e.req && (
                        <button className="logs-req mono" onClick={(ev) => { ev.stopPropagation(); void openTrace(e.req!); }}
                          title="Show this whole request">
                          {e.req}
                        </button>
                      )}
                    </td>
                  </tr>
                  {isOpen && (
                    <tr className="logs-detail">
                      <td colSpan={6}>
                        <pre>{JSON.stringify(e, null, 2)}</pre>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {shown.length >= 800 && <p className="muted logs-note">Showing the newest 800 matches. Narrow the filters to see older ones.</p>}
    </div>
  );
}
