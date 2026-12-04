import { useCallback, useEffect, useState } from "react";
import type { AttendanceRow, StudentApi, StudentHome } from "./studentApi";
import { percent, registerMark, shownTime, shortDate, standing, standingWords } from "./portal";
import { Ring, Section } from "./parts";
import { spanText } from "../records/records";

const PAGE = 40;
type By = "subject" | "week" | "month";
const BY: { key: By; text: string }[] = [{ key: "subject", text: "Subject" }, { key: "week", text: "Week" }, { key: "month", text: "Month" }];

/** Overall; then by subject, week by week or month by month; then every class register, newest first, a page at a time. */
export function StudentAttendance({ home, api, stamp }: { home: StudentHome; api: StudentApi; stamp: number }) {
  const { present, total, bySubject, weeks, months } = home.attendance;
  const [by, setBy] = useState<By>("subject");
  const pct = percent(present, total);
  const s = standing(present, total);
  const [subject, setSubject] = useState("");
  const [rows, setRows] = useState<AttendanceRow[] | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async (before?: string) => {
    setBusy(true); setErr(null);
    try {
      const r = await api.attendance({ before, subject: subject || undefined, limit: PAGE });
      setRows((old) => (before && old ? [...old, ...r.rows] : r.rows));
      setMore(r.rows.length === PAGE);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load your attendance");
    } finally { setBusy(false); }
  }, [api, subject]);
  useEffect(() => { void load(); }, [load, stamp]);

  return (
    <div className="s-page s-attendance">
      <header className="s-hello"><h1>Attendance</h1><p>{home.me.className}</p></header>
      <div className="s-cols">
        <div className="s-col">
          <div className="s-card s-att-big">
            <Ring pct={pct} size={128} stroke={12} label="overall" />
            <div>
              <b className="s-att-count">{present} of {total} classes</b>
              <p>Stay above 75% to sit the end-semester exams.</p>
              {total > 0 && <span className={`s-tag ${s.ok ? "ok" : "bad"}`}>{standingWords(present, total)}</span>}
            </div>
          </div>
          <Section title={by === "subject" ? "By subject" : by === "week" ? "Week by week" : "Month by month"} aside={total > 0 && (
            <span className="s-switch" role="group" aria-label="Count by">
              {BY.map((b) => <button key={b.key} type="button" aria-pressed={by === b.key} onClick={() => setBy(b.key)}>{b.text}</button>)}
            </span>
          )}>
            {!bySubject.length && <p className="s-empty">No classes counted yet.</p>}
            {by !== "subject" && (
              <ul className="s-subjects">
                {(by === "week" ? weeks : months).map((x) => {
                  const p = percent(x.present, x.total) ?? 0;
                  return (
                    <li key={x.from} className={standing(x.present, x.total).ok ? "" : "low"}>
                      <div className="s-subj-row"><b>{spanText(x, by)}</b><span>{x.present} of {x.total} · <strong>{p}%</strong></span></div>
                      <span className="s-meter" aria-hidden="true"><i style={{ width: `${p}%` }} /></span>
                    </li>
                  );
                })}
              </ul>
            )}
            {by === "subject" && <ul className="s-subjects">
              {bySubject.map((x) => {
                const p = percent(x.present, x.total) ?? 0;
                const st = standing(x.present, x.total);
                return (
                  <li key={x.subject} className={st.ok ? "" : "low"}>
                    <div className="s-subj-row"><b>{x.subject}</b><span>{x.present} of {x.total} · <strong>{p}%</strong></span></div>
                    <span className="s-meter" aria-hidden="true"><i style={{ width: `${p}%` }} /></span>
                    {!st.ok && <p className="s-low-note">{standingWords(x.present, x.total)}</p>}
                  </li>
                );
              })}
            </ul>}
          </Section>
        </div>
        <div className="s-col">
          <Section title="Every class" aside={bySubject.length > 1 && (
            <label className="s-select"><span className="sr-only">Subject</span>
              <select value={subject} onChange={(e) => setSubject(e.target.value)}>
                <option value="">All subjects</option>
                {bySubject.map((x) => <option key={x.subject} value={x.subject}>{x.subject}</option>)}
              </select>
            </label>
          )}>
            {err && <p className="s-error" role="alert">{err}</p>}
            {rows && !rows.length && <p className="s-empty">No registers yet.</p>}
            <ul className="s-registers">
              {rows?.map((r) => { const mark = registerMark(r); return (
                <li key={r.cursor} className={mark.tone}>
                  <span className="s-reg-day">{shortDate(r.date)}<small>{shownTime(r.startsAt)}</small></span>
                  <span className="s-reg-subj">{r.subjectName}<small>{r.teacherName}</small></span>
                  <span className="s-reg-mark">{mark.text}</span>
                </li>
              ); })}
            </ul>
            {more && rows && <button type="button" className="s-btn quiet" disabled={busy} onClick={() => load(rows[rows.length - 1].cursor)}>{busy ? "Loading…" : "Show older"}</button>}
          </Section>
        </div>
      </div>
    </div>
  );
}
