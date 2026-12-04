import { useEffect, useId, useState, type FormEvent } from "react";
import { durationText, monthName, monthOf, nextMonth } from "@core";
import { HourWheel } from "./HourWheel";
import { DAY_MAX, dayLabel, dayLines, monthBar, type LibraryCard, type LibraryMonth } from "./library";
import "./library.css";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export type GiveIn = { month: string; minutes: number; reason?: string | null };
export type FixIn = { minutes: number; reason: string };

/**
 * Library hours on a student's page: this month's hours given, done and left,
 * the months before (what was not done carries over), each day's total with
 * what the scans said, and who gave what. The scans themselves never change; a
 * day can be set to a different total, with a reason, by the desk.
 */
export function LibraryPart({ card, today, canGive, canFix, onGive, onFix, giveRequest = 0 }: {
  card: LibraryCard;
  /** "YYYY-MM-DD", this device's date. */
  today: string;
  /** library.hours: may add or take back hours. */
  canGive: boolean;
  /** library.desk: may set a day's total. */
  canFix: boolean;
  onGive: (b: GiveIn) => Promise<unknown> | void;
  onFix: (day: string, b: FixIn) => Promise<unknown> | void;
  /** Goes up each time Add library hours is pressed elsewhere on the page: opens the form. */
  giveRequest?: number;
}) {
  const [giving, setGiving] = useState(false);
  useEffect(() => { if (giveRequest > 0 && canGive) setGiving(true); }, [giveRequest, canGive]);
  const [fixing, setFixing] = useState<string | null>(null);
  const month = monthOf(today);
  const now = card.months.find((m) => m.month === month) ?? null;
  const before = card.months.filter((m) => m.month < month).reverse();
  const ahead = card.grants.filter((g) => g.month > month).reduce((s, g) => s + g.minutes, 0);
  const days = dayLines(card.days);

  return (
    <div className="lib-part">
      {now ? <ThisMonth m={now} daysLeft={card.pace.daysLeft} perDay={card.pace.perDay} />
        : <p className="lib-none">{card.grants.length ? `No hours for ${monthName(month)}.` : "No library hours given."}</p>}
      {ahead > 0 && <p className="lib-ahead">{durationText(ahead)} already given for {monthName(nextMonth(month))}.</p>}

      {canGive && (giving
        ? <GiveForm month={month} onCancel={() => setGiving(false)} onGive={async (b) => { await onGive(b); setGiving(false); }} />
        : <button type="button" className="btn primary lib-give" onClick={() => setGiving(true)}>Add library hours</button>)}

      {before.length > 0 && (
        <ul className="lib-months" aria-label="Earlier months">
          {before.map((m) => (
            <li key={m.month}>
              <b>{monthName(m.month)}</b>
              <span>{durationText(m.owed)} owed · {durationText(m.done)} done</span>
              <span className={m.left ? "lib-carried" : "lib-cleared"}>{m.left ? `${durationText(m.left)} carried over` : "All done"}</span>
            </li>
          ))}
        </ul>
      )}

      {days.length > 0 && (
        <>
          <h4 className="lib-sub">Days in the library</h4>
          <ul className="lib-days">
            {card.days.map((d, i) => (
              <li key={d.day} className={d.fixed ? "fixed" : undefined}>
                <div className="lib-day-head">
                  <b>{dayLabel(d.day)}</b>
                  <span className="lib-day-total">{days[i].total}</span>
                  {canFix && fixing !== d.day && <button type="button" className="btn sm ghost" onClick={() => setFixing(d.day)}>Change</button>}
                </div>
                {days[i].note && <p className="lib-day-note">{days[i].note}</p>}
                {days[i].visits.length > 0 && (
                  <p className="lib-day-scans">{d.fixed ? "Scans: " : ""}{days[i].visits.join(", ")}</p>
                )}
                {d.fixes.length > 1 && (
                  <details className="lib-day-earlier">
                    <summary>Changed {d.fixes.length} times</summary>
                    <ul>{d.fixes.slice(1).map((f) => <li key={f.at}>{durationText(f.minutes)}, set by {f.by}: {f.reason}</li>)}</ul>
                  </details>
                )}
                {fixing === d.day && (
                  <FixForm day={d.day} total={d.total} onCancel={() => setFixing(null)}
                    onFix={async (b) => { await onFix(d.day, b); setFixing(null); }} />
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      {card.grants.length > 0 && (
        <details className="lib-grants">
          <summary>Hours given ({card.grants.length})</summary>
          <ul>
            {card.grants.map((g) => (
              <li key={g.id}>
                <b>{g.minutes < 0 ? "−" : "+"}{durationText(g.minutes)}</b> for {monthName(g.month)} · {g.by}
                {g.reason && <span className="lib-why"> · {g.reason}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function ThisMonth({ m, daysLeft, perDay }: { m: LibraryMonth; daysLeft: number; perDay: number }) {
  const b = monthBar(m);
  return (
    <div className="lib-month">
      <div className="lib-figures">
        <span><small>Owed</small><b>{b.owed}</b></span>
        <span><small>Done</small><b>{b.done}</b></span>
        <span className={m.left ? "left" : "clear"}><small>Left</small><b>{b.left}</b></span>
      </div>
      <div className="lib-bar" role="img" aria-label={`${b.done} of ${b.owed} done in ${monthName(m.month)}`}>
        <i style={{ inlineSize: `${b.percent}%` }} />
      </div>
      <p className="lib-pace">
        {monthName(m.month)}{m.carried > 0 && <> · {durationText(m.carried)} carried in</>}
        {" · "}{daysLeft} {daysLeft === 1 ? "day" : "days"} left
        {perDay > 0 && <> · about {durationText(perDay)} a day</>}
      </p>
    </div>
  );
}

/** Hours for this month or next, on the wheel. Taking hours back needs a reason. */
function GiveForm({ month, onGive, onCancel }: { month: string; onGive: (b: GiveIn) => Promise<void>; onCancel: () => void }) {
  const id = useId();
  const [minutes, setMinutes] = useState(120);
  const [which, setWhich] = useState(month);
  const [back, setBack] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const months = [month, nextMonth(month)];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (back && !reason.trim()) { setErr("Say why the hours are taken back."); return; }
    setBusy(true); setErr(null);
    try { await onGive({ month: which, minutes: back ? -minutes : minutes, reason: reason.trim() || null }); }
    catch (x) { setErr(errText(x)); setBusy(false); }
  };

  return (
    <form className="lib-form" onSubmit={(e) => void submit(e)}>
      <div className="lib-form-row">
        <HourWheel value={minutes} onChange={setMinutes} label={back ? "Hours to take back" : "Hours to add"} />
        <div className="lib-form-side">
          <fieldset className="lib-seg">
            <legend>For</legend>
            {months.map((m) => (
              <label key={m}><input type="radio" name={`${id}-m`} checked={which === m} onChange={() => setWhich(m)} />{monthName(m)}</label>
            ))}
          </fieldset>
          <label className="lib-check"><input type="checkbox" checked={back} onChange={(e) => setBack(e.target.checked)} />Take hours back</label>
          <label className="lib-field">
            <span>Reason{back ? "" : " (optional)"}</span>
            <input type="text" maxLength={200} value={reason} required={back} onChange={(e) => setReason(e.target.value)} />
          </label>
        </div>
      </div>
      {err && <p className="lib-err" role="alert">{err}</p>}
      <div className="lib-form-actions">
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className="btn primary" disabled={busy}>
          {back ? `Take back ${durationText(minutes)}` : `Add ${durationText(minutes)}`} {back ? "from" : "for"} {monthName(which)}
        </button>
      </div>
    </form>
  );
}

const HOURS = Array.from({ length: DAY_MAX / 60 + 1 }, (_, i) => i);
const MINUTES = Array.from({ length: 12 }, (_, i) => i * 5);

/** A day's total set by the desk. The scans stay as they were. */
function FixForm({ day, total, onFix, onCancel }: { day: string; total: number; onFix: (b: FixIn) => Promise<void>; onCancel: () => void }) {
  const [h, setH] = useState(Math.floor(total / 60));
  const [m, setM] = useState(total % 60 - (total % 5));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const minutes = Math.min(DAY_MAX, h * 60 + m);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) { setErr("Say why the day is changed."); return; }
    setBusy(true); setErr(null);
    try { await onFix({ minutes, reason: reason.trim() }); }
    catch (x) { setErr(errText(x)); setBusy(false); }
  };

  return (
    <form className="lib-form lib-fix" onSubmit={(e) => void submit(e)} aria-label={`Change ${dayLabel(day)}`}>
      <div className="lib-fix-row">
        <label className="lib-field"><span>Hours</span>
          <select value={h} onChange={(e) => setH(Number(e.target.value))}>{HOURS.map((x) => <option key={x} value={x}>{x}</option>)}</select>
        </label>
        <label className="lib-field"><span>Minutes</span>
          <select value={m} disabled={h * 60 >= DAY_MAX} onChange={(e) => setM(Number(e.target.value))}>{MINUTES.map((x) => <option key={x} value={x}>{x}</option>)}</select>
        </label>
        <label className="lib-field grow"><span>Reason</span>
          <input type="text" maxLength={200} required value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
      </div>
      {err && <p className="lib-err" role="alert">{err}</p>}
      <div className="lib-form-actions">
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className="btn primary" disabled={busy}>Set to {durationText(minutes)}</button>
      </div>
    </form>
  );
}
