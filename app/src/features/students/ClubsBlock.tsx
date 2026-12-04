import { useState } from "react";
import {
  confirmMembership, declineMembership, endMembership, requestMembership,
  type MembershipState, type StudentField, type StudentMembership,
} from "../../data/api/studentFields";
import type { Student } from "../../data/api/students";
import { CONFIRM_REASONS, DECLINE_REASONS, END_REASONS } from "./fields";

type Props = {
  student: Student;
  clubs: StudentField[];
  /** Whether this person may put the student's name down for a club. */
  canRequest: boolean;
  /** Whether this person may confirm, decline and end. */
  canDecide: boolean;
  onChanged: () => void;
  toast: (text: string, tone?: "ok" | "bad" | "info") => void;
};

type Answering = { id: string; mode: "confirm" | "decline" | "end" };

const STATE_TEXT: Record<MembershipState, string> = {
  REQUESTED: "Waiting for confirmation", CONFIRMED: "Member", DECLINED: "Declined", ENDED: "Ended",
};

const REASONS = { confirm: CONFIRM_REASONS, decline: DECLINE_REASONS, end: END_REASONS } as const;
const ASK = { confirm: "Confirm because", decline: "Decline because", end: "End because" } as const;

/**
 * A student's clubs and memberships. Asking to join is one tap; confirming (a
 * payment taken at the office, a teacher's approval) is one tap on a ready reason,
 * so nobody types a note. Each tap is kept with who made it and when.
 */
export function ClubsBlock({ student, clubs, canRequest, canDecide, onChanged, toast }: Props) {
  const [list, setList] = useState<StudentMembership[]>(student.memberships ?? []);
  const [answering, setAnswering] = useState<Answering | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (work: () => Promise<StudentMembership>, done: string) => {
    setBusy(true);
    try {
      const row = await work();
      setList((cur) => (cur.some((m) => m.id === row.id) ? cur.map((m) => (m.id === row.id ? row : m)) : [...cur, row]));
      setAnswering(null);
      toast(done, "ok");
      onChanged();
    } catch (e) {
      toast(e instanceof Error ? e.message : "That did not work", "bad");
    } finally { setBusy(false); }
  };

  return (
    <section className="clubs" aria-label="Clubs and memberships">
      {clubs.map((f) => {
        const mine = list.filter((m) => m.fieldId === f.id);
        const open = mine.filter((m) => m.state === "REQUESTED" || m.state === "CONFIRMED");
        const one = !f.rules?.several;
        const needs = f.rules?.needsConfirm !== false;
        return (
          <div key={f.id} className="club-field">
            <h3>{f.label}</h3>
            {f.options.filter((o) => !o.archived || open.some((m) => m.optionId === o.id)).length === 0 && (
              <p className="ctl-hint">No clubs have been added to this field yet.</p>
            )}
            <ul className="club-list">
              {f.options.filter((o) => !o.archived || open.some((m) => m.optionId === o.id)).map((o) => {
                const m = open.find((x) => x.optionId === o.id);
                const last = mine.filter((x) => x.optionId === o.id && !open.includes(x)).at(-1);
                const blocked = one && open.length > 0 && !m;
                return (
                  <li key={o.id} className="club-row">
                    <div className="club-name">
                      <b>{o.label}</b>
                      {m && <span className={`pill${m.state === "CONFIRMED" ? " gold" : ""}`}>{STATE_TEXT[m.state]}</span>}
                      {!m && last && <span className="pill">{STATE_TEXT[last.state]}</span>}
                    </div>
                    <div className="club-acts">
                      {!m && canRequest && (
                        <button type="button" className="btn ghost sm" disabled={busy || blocked}
                                title={blocked ? "One club at a time. End the other one first." : undefined}
                                onClick={() => void run(() => requestMembership(student.id, o.id), needs ? `${o.label}: asked, waiting for confirmation` : `Added to ${o.label}`)}>
                          {needs ? "Ask to join" : "Add"}
                        </button>
                      )}
                      {m?.state === "REQUESTED" && canDecide && (
                        <>
                          <button type="button" className="btn primary sm" disabled={busy} onClick={() => setAnswering({ id: m.id, mode: "confirm" })}>Confirm…</button>
                          <button type="button" className="btn ghost sm" disabled={busy} onClick={() => setAnswering({ id: m.id, mode: "decline" })}>Decline…</button>
                        </>
                      )}
                      {m?.state === "CONFIRMED" && canDecide && (
                        <button type="button" className="btn ghost sm" disabled={busy} onClick={() => setAnswering({ id: m.id, mode: "end" })}>End…</button>
                      )}
                    </div>
                    {m && answering?.id === m.id && (
                      <div className="reasons" role="group" aria-label={ASK[answering.mode]}>
                        <span className="ctl-hint">{ASK[answering.mode]}</span>
                        {REASONS[answering.mode].map((r) => (
                          <button key={r} type="button" className="chip" disabled={busy}
                                  onClick={() => void run(
                                    () => (answering.mode === "confirm" ? confirmMembership(m.id, r) : answering.mode === "decline" ? declineMembership(m.id, r) : endMembership(m.id, r)),
                                    answering.mode === "confirm" ? `${o.label}: confirmed` : answering.mode === "decline" ? `${o.label}: declined` : `${o.label}: ended`,
                                  )}>{r}</button>
                        ))}
                        <button type="button" className="chip" onClick={() => setAnswering(null)}>Cancel</button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </section>
  );
}
