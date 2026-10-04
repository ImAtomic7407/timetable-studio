import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../../store/store";
import { isBackendDomain } from "../../data/domains/registry";
import { Icon } from "../../ui/Icon";
import { Modal } from "../../ui/Modal";
import {
  ago, daysBetween, leaveApi, leaveWhen, PART_LABEL, STATUS_WORD, todayIso,
  type Leave, type LeaveInput, type LeavePart,
} from "./leaveApi";
import { useLive } from "../../data/api/live";

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** How often the page asks again while it is open — requests arrive from teachers. */

/**
 * Leave, for the registrar. Requests from teachers wait at the top to be
 * answered; below is who is away and when. Leave added here is approved at
 * once, and shows in attendance as on leave.
 */
export function LeavePage() {
  if (!isBackendDomain("auth")) {
    return (
      <div className="page scroll">
        <h1>Leave</h1>
        <p className="lede">
          Leave is kept on the server, so teachers and the registrar see the same requests. This copy of the app is
          running on its own sample data — sign in against the server to manage leave.
        </p>
      </div>
    );
  }
  return <LeaveDesk />;
}

type Window = "coming" | "earlier" | "all";

function LeaveDesk() {
  const { snap, toast } = useStore();
  const [data, setData] = useState<{ today: string; leave: Leave[] } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [win, setWin] = useState<Window>("coming");
  const [q, setQ] = useState("");

  /**
   * The page is the scrolling box. Answering a request takes its card out of the
   * waiting block, so the page gets shorter and the browser would slide the reader
   * back towards the top. Hold them where they were. (Same reason as AttendancePage.)
   */
  const pageRef = useRef<HTMLDivElement>(null);
  const keepAt = useRef<number | null>(null);

  const applyData = useCallback((next: { today: string; leave: Leave[] }) => {
    keepAt.current = pageRef.current?.scrollTop ?? null;
    setData(next);
  }, []);

  useLayoutEffect(() => {
    const el = pageRef.current;
    if (el && keepAt.current !== null) el.scrollTop = keepAt.current;
    keepAt.current = null;
  }, [data]);

  const refresh = useCallback(async () => {
    try {
      applyData(await leaveApi.all());
      setLoadError(null);
    } catch (err) {
      setLoadError(message(err));
    }
  }, [applyData]);

  useEffect(() => {
    void refresh();
  }, [refresh]);
  useLive(["leave"], () => void refresh());

  const act = async (id: string, run: () => Promise<Leave>, done: (l: Leave) => string) => {
    setBusy(id);
    try {
      toast(done(await run()), "ok");
      await refresh();
    } catch (err) {
      toast(message(err), "bad");
    } finally {
      setBusy(null);
    }
  };

  const today = data?.today ?? todayIso();
  const waiting = (data?.leave ?? []).filter((l) => l.status === "pending");
  const awayToday = (data?.leave ?? []).filter((l) => l.status === "approved" && l.fromDate <= today && l.toDate >= today);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data?.leave ?? [])
      .filter((l) => l.status !== "pending")
      .filter((l) =>
        win === "all" ? true
        : win === "coming" ? l.status === "approved" && l.toDate >= today
        : l.toDate < today || l.status !== "approved")
      .filter((l) => !needle || l.teacherName.toLowerCase().includes(needle))
      .sort((a, b) => (win === "coming" ? a.fromDate.localeCompare(b.fromDate) : b.fromDate.localeCompare(a.fromDate)));
  }, [data, win, q, today]);

  const teachers = useMemo(
    () => (snap?.teachers ?? []).map((t) => ({ key: t.id, name: t.name })).sort((a, b) => a.name.localeCompare(b.name)),
    [snap],
  );

  return (
    <div className="page scroll leave-page" ref={pageRef}>
      <div className="page-head">
        <div>
          <h1>Leave</h1>
          <p className="lede">
            Teachers ask from their own account and the request waits here. Leave you add is approved at once.
            Approved leave shows in attendance, and its classes are listed as needing cover.
          </p>
        </div>
        <div className="page-head-tools">
          <button className="btn primary" onClick={() => setAdding(true)}>
            <Icon name="plus" size={14} /> Add leave
          </button>
        </div>
      </div>

      {loadError && <div className="note bad">Could not load leave: {loadError}</div>}

      <div className="leave-today">
        <span className="leave-today-label">Away today</span>
        {awayToday.length ? (
          <ul>
            {awayToday.map((l) => (
              <li key={l.id}>
                {l.teacherName}
                {l.part !== "full" && <span className="muted"> · {PART_LABEL[l.part].toLowerCase()}</span>}
              </li>
            ))}
          </ul>
        ) : <span className="muted">Nobody is on leave today.</span>}
      </div>

      <section className="leave-section">
        <div className="section-head">
          <h2>Waiting for an answer{waiting.length ? <span className="leave-count">{waiting.length}</span> : null}</h2>
        </div>
        {!data ? (
          <p className="muted">Loading…</p>
        ) : waiting.length === 0 ? (
          <p className="leave-empty">Nothing is waiting. When a teacher asks for leave, it appears here and in the bell.</p>
        ) : (
          <div className="leave-asks">
            {waiting.map((l) => (
              <RequestCard
                key={l.id}
                l={l}
                today={today}
                busy={busy === l.id}
                onApprove={() => act(l.id, () => leaveApi.decide(l.id, true), (x) => `Approved ${x.teacherName}'s leave`)}
                onDecline={(note) => act(l.id, () => leaveApi.decide(l.id, false, note), (x) => `Declined ${x.teacherName}'s leave`)}
              />
            ))}
          </div>
        )}
      </section>

      <section className="leave-section">
        <div className="section-head">
          <h2>Who is away</h2>
          <div className="rest">
            <div className="segmented" role="group" aria-label="Which leave">
              {([["coming", "Today and coming up"], ["earlier", "Earlier and answered"], ["all", "All"]] as const).map(([k, label]) => (
                <button key={k} aria-pressed={win === k} onClick={() => setWin(k)}>{label}</button>
              ))}
            </div>
            <input className="input leave-search" placeholder="Search teacher" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </div>
        {rows.length === 0 ? (
          <p className="leave-empty">
            {q ? "No leave matches that name." : win === "coming" ? "Nobody has leave coming up." : "No leave here yet."}
          </p>
        ) : (
          <div className="table-wrap">
            <table className="data leave-table">
              <thead>
                <tr><th>Teacher</th><th>When</th><th>Reason</th><th>Status</th><th /></tr>
              </thead>
              <tbody>
                {rows.map((l) => {
                  const canCancel = (l.status === "approved" && l.toDate >= today);
                  return (
                    <tr key={l.id} className={l.status}>
                      <td className="name">
                        {l.teacherName}
                        <span className="sub">{l.askedByTeacher ? "Asked by the teacher" : `Added by ${l.requestedBy ?? "the registrar"}`}</span>
                      </td>
                      <td>
                        <span className="mono">{leaveWhen(l)}</span>
                        {l.fromDate <= today && l.toDate >= today && l.status === "approved" && <span className="sub">Away now</span>}
                      </td>
                      <td className="leave-reason">{l.reason || <span className="muted">—</span>}
                        {l.decisionNote && <span className="sub">“{l.decisionNote}”</span>}
                      </td>
                      <td>
                        <span className={`leave-status ${l.status}`}>{STATUS_WORD[l.status]}</span>
                        {l.decidedBy && l.status !== "approved" && <span className="sub">by {l.decidedBy}</span>}
                      </td>
                      <td className="actions">
                        {canCancel && (
                          <button className="btn ghost sm" disabled={busy === l.id}
                                  onClick={() => act(l.id, () => leaveApi.cancel(l.id), (x) => `Cancelled ${x.teacherName}'s leave`)}>
                            Cancel leave
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {adding && (
        <AddLeaveModal
          teachers={teachers}
          onClose={() => setAdding(false)}
          onAdded={(l) => { setAdding(false); toast(`Leave added for ${l.teacherName}`, "ok"); void refresh(); }}
        />
      )}
    </div>
  );
}

function RequestCard({ l, today, busy, onApprove, onDecline }: {
  l: Leave;
  today: string;
  busy: boolean;
  onApprove: () => void;
  onDecline: (note: string) => void;
}) {
  const [declining, setDeclining] = useState(false);
  const [note, setNote] = useState("");
  const ahead = daysBetween(today, l.fromDate) - 1;
  const soon = ahead <= 0 ? "Starts today" : ahead === 1 ? "Starts tomorrow" : `In ${ahead} days`;
  return (
    <article className="leave-ask">
      <header>
        <h3>{l.teacherName}</h3>
        <span className={`leave-soon${ahead <= 1 ? " near" : ""}`}>{soon}</span>
      </header>
      <p className="leave-ask-when">{leaveWhen(l)}</p>
      <p className="leave-ask-reason">{l.reason ? `“${l.reason}”` : <span className="muted">No reason given</span>}</p>
      <p className="leave-ask-meta">Asked {ago(l.createdAt)}</p>
      {declining ? (
        <div className="leave-decline">
          <input className="input" autoFocus placeholder="Why not? (the teacher sees this)" maxLength={300}
                 value={note} onChange={(e) => setNote(e.target.value)}
                 onKeyDown={(e) => e.key === "Enter" && onDecline(note)} />
          <div className="leave-ask-actions">
            <button className="btn ghost sm" onClick={() => setDeclining(false)}>Back</button>
            <button className="btn sm danger" disabled={busy} onClick={() => onDecline(note)}>Decline</button>
          </div>
        </div>
      ) : (
        <div className="leave-ask-actions">
          <button className="btn ghost sm" disabled={busy} onClick={() => setDeclining(true)}>Decline…</button>
          <button className="btn sm approve" disabled={busy} onClick={onApprove}>
            <Icon name="check" size={14} /> Approve
          </button>
        </div>
      )}
    </article>
  );
}

// ---- The leave form, shared with a teacher's own page --------------------------------

export function LeaveFields({ value, onChange, minDate }: {
  value: Required<LeaveInput>;
  onChange: (next: Required<LeaveInput>) => void;
  minDate?: string;
}) {
  const oneDay = value.fromDate === value.toDate;
  return (
    <>
      <div className="row">
        <label className="field"><span>First day</span>
          <input type="date" min={minDate} value={value.fromDate} required
                 onChange={(e) => {
                   const fromDate = e.target.value;
                   onChange({ ...value, fromDate, toDate: value.toDate < fromDate ? fromDate : value.toDate });
                 }} />
        </label>
        <label className="field"><span>Last day</span>
          <input type="date" min={value.fromDate || minDate} value={value.toDate} required
                 onChange={(e) => {
                   const toDate = e.target.value;
                   onChange({ ...value, toDate, part: toDate === value.fromDate ? value.part : "full" });
                 }} />
        </label>
      </div>
      <div className="field">
        <span>How much of the day</span>
        <div className="segmented" role="group" aria-label="How much of the day">
          {(["full", "first_half", "second_half"] as LeavePart[]).map((p) => (
            <button key={p} type="button" aria-pressed={value.part === p} disabled={!oneDay && p !== "full"}
                    onClick={() => onChange({ ...value, part: p })}>
              {PART_LABEL[p]}
            </button>
          ))}
        </div>
        {!oneDay && <small className="leave-hint">A morning or afternoon is for a single day.</small>}
      </div>
      <label className="field"><span>Reason (optional)</span>
        <textarea maxLength={300} value={value.reason} placeholder="Medical, family function, exam duty…"
                  onChange={(e) => onChange({ ...value, reason: e.target.value })} />
      </label>
    </>
  );
}

export const blankLeave = (from = todayIso()): Required<LeaveInput> => ({ fromDate: from, toDate: from, part: "full", reason: "" });

/** Record leave for a teacher — approved at once. Used here and from the Teachers page. */
export function AddLeaveModal({ teachers, teacherKey, onClose, onAdded }: {
  teachers: { key: string; name: string }[];
  teacherKey?: string;
  onClose: () => void;
  onAdded: (l: Leave) => void;
}) {
  const [who, setWho] = useState(teacherKey ?? "");
  const [form, setForm] = useState(blankLeave());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const fixed = teachers.find((t) => t.key === teacherKey);

  const save = async () => {
    if (!who) return setError("Choose the teacher");
    setSaving(true);
    setError(null);
    try {
      onAdded(await leaveApi.add({ ...form, teacherKey: who }));
    } catch (err) {
      setError(message(err));
      setSaving(false);
    }
  };

  return (
    <Modal
      title={fixed ? `Leave for ${fixed.name}` : "Add leave"}
      subtitle="Approved as soon as you add it. The teacher is told, and their classes show as needing cover."
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={saving} onClick={save}>{saving ? "Adding…" : "Add leave"}</button>
        </>
      }
    >
      {!fixed && (
        <label className="field"><span>Teacher</span>
          <select value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">Choose a teacher…</option>
            {teachers.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}
          </select>
        </label>
      )}
      <LeaveFields value={form} onChange={setForm} />
      {error && <div className="note bad">{error}</div>}
    </Modal>
  );
}
