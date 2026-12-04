import { useEffect, useState } from "react";
import { changesLine } from "./changesLine";
import { lastUpdated } from "./pack";
import { keepsCopy } from "./platform";
import { clearNotApplied, counts, notAppliedLine, type Waiting } from "./queue";
import { clearRefusedUploads, outboxCounts, refusedUploadLine, type OutboxItem } from "./outbox";

type Look = { line: string; button: string };

/** `toSend` counts waiting marks and waiting uploads; `refusedUploads` are uploads the college did not take. */
export type ChangesState = { toSend: number; notApplied: Waiting[]; refusedUploads?: OutboxItem[]; lastUpdated: Date | null };

/** The row as drawn, from a known state (kept apart so it can be checked without a phone). */
export function ChangesView({ state, now, look, open, onOpen, onOk }: {
  state: ChangesState; now: Date; look: Look; open: boolean; onOpen: () => void; onOk: () => void;
}) {
  const refused = state.refusedUploads ?? [];
  const line = changesLine({ toSend: state.toSend, notApplied: state.notApplied.length + refused.length, lastUpdated: state.lastUpdated, now });
  if (!line) return null;
  return (
    <div className="changes-row" role="status">
      {line.text && <p className={look.line}>{line.text}</p>}
      {line.notAccepted && !open && (
        <button type="button" className={look.button} onClick={onOpen}>{line.notAccepted}</button>
      )}
      {line.notAccepted && open && (
        <div className="changes-list">
          <p className={look.line}><b>{line.notAccepted}</b></p>
          <ul>
            {state.notApplied.map((w) => <li key={w.item.itemId} className={look.line}>{w.answer ? notAppliedLine(w.answer) : ""}</li>)}
            {refused.map((i) => <li key={i.key} className={look.line}>{refusedUploadLine(i)}</li>)}
          </ul>
          <button type="button" className={look.button} onClick={onOk}>OK</button>
        </div>
      )}
    </div>
  );
}

/** Phone app only: freshness of the kept copy and changes still to send. */
export function ChangesRow({ look }: { look: Look }) {
  const [state, setState] = useState<ChangesState | null>(null);
  const [open, setOpen] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!keepsCopy()) return;
    let gone = false;
    void (async () => {
      const [c, o, at] = await Promise.all([counts(), outboxCounts(), lastUpdated()]);
      if (!gone) setState({ toSend: c.toSend + o.toSend, notApplied: c.notApplied, refusedUploads: o.refused, lastUpdated: at });
    })().catch(() => {});
    const again = window.setInterval(() => setTick((t) => t + 1), 30_000);
    return () => { gone = true; window.clearInterval(again); };
  }, [tick]);
  if (!keepsCopy() || !state) return null;
  return (
    <ChangesView
      state={state} now={new Date()} look={look} open={open}
      onOpen={() => setOpen(true)}
      onOk={() => { void Promise.all([clearNotApplied(), clearRefusedUploads()]).then(() => { setOpen(false); setTick((t) => t + 1); }); }}
    />
  );
}
