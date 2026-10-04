import { useCallback, useEffect, useState } from "react";
import { useStore } from "../../store/store";
import { isBackendDomain } from "../../data/domains/registry";
import { blankLeave, LeaveFields } from "../ops/LeavePage";
import { leaveApi, leaveWhen, STATUS_WORD, todayIso, type Leave } from "../ops/leaveApi";
import { useLive } from "../../data/api/live";

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** A teacher's own leave: ask for it, see the answer, withdraw it while it waits. */
export function MyLeavePage() {
  if (!isBackendDomain("auth")) {
    return (
      <div className="page scroll">
        <h1>My leave</h1>
        <p className="lede">Leave requests go to the registrar through the server. Sign in against the server to ask for leave.</p>
      </div>
    );
  }
  return <MyLeave />;
}

function MyLeave() {
  const { toast } = useStore();
  const [data, setData] = useState<{ today: string; teacher: { key: string; name: string } | null; leave: Leave[] } | null>(null);
  const [form, setForm] = useState(blankLeave());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setData(await leaveApi.mine());
    } catch (err) {
      setError(message(err));
    }
  }, []);
  useEffect(() => void refresh(), [refresh]);
  useLive(["leave"], () => void refresh());

  const today = data?.today ?? todayIso();

  const ask = async () => {
    setSaving(true);
    setError(null);
    try {
      await leaveApi.ask(form);
      toast("Sent to the registrar", "ok");
      setForm(blankLeave(today));
      await refresh();
    } catch (err) {
      setError(message(err));
    } finally {
      setSaving(false);
    }
  };

  const cancel = async (l: Leave) => {
    setBusy(l.id);
    try {
      await leaveApi.cancel(l.id);
      toast("Request withdrawn", "ok");
      await refresh();
    } catch (err) {
      toast(message(err), "bad");
    } finally {
      setBusy(null);
    }
  };

  if (data && !data.teacher) {
    return (
      <div className="page scroll">
        <h1>My leave</h1>
        <p className="lede">
          This account isn't linked to a teacher on the published timetable yet. Ask the registrar to link it,
          then you can ask for leave here.
        </p>
      </div>
    );
  }

  const leave = data?.leave ?? [];
  const current = leave
    .filter((l) => l.toDate >= today && (l.status === "pending" || l.status === "approved"))
    .sort((a, b) => a.fromDate.localeCompare(b.fromDate));
  const past = leave.filter((l) => !current.includes(l));

  return (
    <div className="page scroll myleave-page">
      <div className="page-head">
        <div>
          <h1>My leave</h1>
          <p className="lede">Ask here and the registrar is told at once. You'll get their answer in the bell, top right.</p>
        </div>
      </div>

      <div className="myleave-grid">
        <section className="panel myleave-ask">
          <h2>Ask for leave</h2>
          <LeaveFields value={form} onChange={setForm} minDate={today} />
          {error && <div className="note bad">{error}</div>}
          <button className="btn primary" disabled={saving || !data} onClick={ask}>
            {saving ? "Sending…" : "Send to the registrar"}
          </button>
        </section>

        <section className="myleave-list">
          <h2>Coming up</h2>
          {!data ? <p className="muted">Loading…</p>
            : current.length === 0 ? <p className="leave-empty">No leave coming up.</p>
            : <ul>{current.map((l) => <MyRow key={l.id} l={l} busy={busy === l.id} onCancel={l.status === "pending" ? () => cancel(l) : undefined} />)}</ul>}
          {past.length > 0 && (
            <>
              <h2>Earlier and answered</h2>
              <ul>{past.map((l) => <MyRow key={l.id} l={l} />)}</ul>
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function MyRow({ l, busy, onCancel }: { l: Leave; busy?: boolean; onCancel?: () => void }) {
  return (
    <li className={`myleave-row ${l.status}`}>
      <div>
        <b>{leaveWhen(l)}</b>
        {l.reason && <span className="sub">{l.reason}</span>}
        {l.decisionNote && <span className="sub">Registrar: “{l.decisionNote}”</span>}
        {!l.askedByTeacher && <span className="sub">Added by the registrar</span>}
        {l.status === "approved" && <span className="sub">To change it, ask the office</span>}
      </div>
      <span className={`leave-status ${l.status}`}>{STATUS_WORD[l.status]}</span>
      {onCancel && (
        <button className="btn ghost sm" disabled={busy} onClick={onCancel}>
          Withdraw
        </button>
      )}
    </li>
  );
}
