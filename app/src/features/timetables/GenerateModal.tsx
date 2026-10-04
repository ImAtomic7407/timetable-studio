import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../../store/store";
import { Modal } from "../../ui/Modal";
import { describeOutcome, filledTheWeek, preflight, succeeded } from "../../domain/generation";
import type { GenerationSummary, Timetable } from "../../domain/types";

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/**
 * Generate the week for one draft: what will happen and what it will respect,
 * then the wait, then what came out. `resultOnly` reopens the last result.
 */
export function GenerateModal({ timetable, onClose, resultOnly = false }: {
  timetable: Timetable; onClose: () => void; resultOnly?: boolean;
}) {
  const {
    generateTimetable, serverTimetables, setRoute, allowedRoutes, undo, canUndo,
    activeTimetable, openTimetable,
  } = useStore();
  const [phase, setPhase] = useState<"setup" | "running" | "result">(resultOnly ? "result" : "setup");
  const [elapsed, setElapsed] = useState(0);
  const [summary, setSummary] = useState<GenerationSummary | null>(resultOnly ? timetable.lastGeneration ?? null : null);
  // Set on every mount, not just the first: React's development mode mounts twice.
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);

  useEffect(() => {
    if (phase !== "running") return;
    const started = Date.now();
    const tick = window.setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(tick);
  }, [phase]);

  const { rules } = timetable.config;
  const problems = useMemo(() => preflight(timetable.config), [timetable.config]);
  const walls = rules.filter((r) => r.weight >= 100);
  const heaviest = rules.filter((r) => r.weight > 0 && r.weight < 100)
    .sort((a, b) => b.weight - a.weight).slice(0, 5);
  const ruleName = (id: string) => rules.find((r) => r.id === id)?.name ?? id;

  const run = async () => {
    setElapsed(0);
    setPhase("running");
    const result = await generateTimetable(timetable.id);
    if (!open.current) return; // closed while it ran: the toast carries the news
    if (!result?.lastGeneration) { setPhase("setup"); return; }
    setSummary(result.lastGeneration);
    setPhase("result");
  };

  const isOpenDraft = activeTimetable?.id === timetable.id;
  const title = phase === "result" ? "The new week" : "Generate the week";

  if (phase === "running") {
    return (
      <Modal title={title} onClose={() => { /* generating: keep the dialog until it is left on purpose */ }}
             footer={<button className="btn" onClick={onClose}>Keep working</button>}>
        <div className="gen-running" role="status" aria-live="polite">
          <div><b className="gen-elapsed">{elapsed} s</b><span className="gen-of">stops by 3 min at the latest</span></div>
          <div className="gen-bar" aria-hidden="true"><i /></div>
          <p>The grid stays as it is until the new week is ready. You can keep working — the result arrives as a message.</p>
        </div>
      </Modal>
    );
  }

  if (phase === "result" && summary) {
    // A placed week may still break a rule set to 100; it is shown, but never as a success.
    const placed = filledTheWeek(summary);
    const ok = succeeded(summary);
    const bent = summary.breakdown.filter((b) => b.count > 0).sort((a, b) => b.weight - a.weight || b.count - a.count);
    return (
      <Modal title={title} subtitle={`“${timetable.name}” · ${when(summary.at)} by ${summary.by}`} onClose={onClose}
             footer={
               <>
                 <button className="btn ghost" onClick={onClose}>Close</button>
                 {placed && !resultOnly && isOpenDraft && canUndo && (
                   <button className="btn" onClick={async () => { await undo(); onClose(); }}>Undo generation</button>
                 )}
                 {placed && !isOpenDraft && (
                   <button className="btn primary" onClick={() => { openTimetable(timetable.id); onClose(); }}>Open it</button>
                 )}
                 {placed && isOpenDraft && allowedRoutes.includes("conflicts") && (
                   <button className="btn primary" onClick={() => { onClose(); setRoute("conflicts"); }}>Open the conflicts</button>
                 )}
               </>
             }>
        <div className="gen-result">
          <p className={`gen-outcome${ok ? "" : " bad"}`}>{describeOutcome(summary)}</p>
          {placed && (
            <dl className="kv">
              <div><dt>Never-break rules broken</dt><dd className="mono">{summary.hardRulesBroken}</dd></div>
            </dl>
          )}
          {placed && bent.length > 0 && (
            <>
              <span className="ctl-label">Rules bent to make it fit, heaviest first</span>
              <ol className="gen-ranked">
                {bent.map((b) => (
                  <li key={b.ruleId}>
                    <span>{ruleName(b.ruleId)}</span>
                    <span className="gen-count">{b.count} time{b.count === 1 ? "" : "s"}</span>
                    <b title="Weight">{b.weight}</b>
                  </li>
                ))}
              </ol>
            </>
          )}
          {ok && bent.length === 0 && <p className="gen-quiet">No rule had to be bent.</p>}
          {!placed && summary.diagnostics.length > 0 && (
            <>
              <span className="ctl-label">What stood in the way</span>
              <ul className="gen-problems">{summary.diagnostics.map((d) => <li key={d}>{d}</li>)}</ul>
            </>
          )}
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={title} subtitle={`“${timetable.name}”`} onClose={onClose}
           footer={
             <>
               <button className="btn ghost" onClick={onClose}>Cancel</button>
               {serverTimetables && (
                 <button className="btn primary" disabled={problems.length > 0} onClick={run}>Generate</button>
               )}
             </>
           }>
      <p className="gen-lede">
        Every unlocked slot in “{timetable.name}” is rebuilt from this draft's setup and rules.
        Locked slots stay where they are. It looks for the best week the rules allow and stops as soon as
        it has found it — never longer than 3 minutes.
      </p>

      {!serverTimetables && (
        <p className="gen-offline">Generating needs the server — start it with the launcher.</p>
      )}

      {problems.length > 0 && (
        <>
          <span className="ctl-label">Fix these first</span>
          <ul className="gen-problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
        </>
      )}

      <div className="gen-rules">
        <div>
          <span className="ctl-label">Never broken</span>
          <p>{walls.map((r) => r.name).join(" · ") || "No rule is set to 100"}</p>
        </div>
        {heaviest.length > 0 && (
          <div>
            <span className="ctl-label">Weighed most after those</span>
            <ol className="gen-ranked">
              {heaviest.map((r) => <li key={r.id}><span>{r.name}</span><b title="Weight">{r.weight}</b></li>)}
            </ol>
          </div>
        )}
        {allowedRoutes.includes("rules") && (
          <button className="btn sm ghost gen-rules-link" onClick={() => { onClose(); setRoute("rules"); }}>
            Change the rules
          </button>
        )}
      </div>
    </Modal>
  );
}
