import { useState } from "react";
import { Modal } from "../../ui/Modal";
import {
  confirmMembership, declineMembership, listPendingMemberships, type PendingMembership,
} from "../../data/api/studentFields";
import { PagedEnd } from "../admin/PagedEnd";
import { usePaged } from "../admin/usePaged";
import { CONFIRM_REASONS, DECLINE_REASONS } from "./fields";
import { Person } from "../../shell/Person";

type Props = {
  /** Whether this person may answer, or only look. */
  canDecide: boolean;
  /** After an answer: the page counts again. */
  onAnswered: () => void;
  onClose: () => void;
  toast: (text: string, tone?: "ok" | "bad" | "info") => void;
};

const day = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
};

/**
 * Everyone whose club request still waits for staff: the ones to answer when the
 * payment was taken at the office or the club teacher said yes. One tap on a ready
 * reason answers, and the row leaves the list.
 */
export function WaitingModal({ canDecide, onAnswered, onClose, toast }: Props) {
  const list = usePaged<PendingMembership>((before) => listPendingMemberships({ before }), []);
  const [open, setOpen] = useState<{ id: string; mode: "confirm" | "decline" } | null>(null);
  const [busy, setBusy] = useState(false);

  const answer = async (row: PendingMembership, mode: "confirm" | "decline", reason: string) => {
    setBusy(true);
    try {
      await (mode === "confirm" ? confirmMembership(row.id, reason) : declineMembership(row.id, reason));
      toast(`${row.studentName}: ${row.optionLabel} ${mode === "confirm" ? "confirmed" : "declined"}`, "ok");
      list.remove(row.id);
      setOpen(null);
      onAnswered();
    } catch (e) {
      toast(e instanceof Error ? e.message : "That did not work", "bad");
    } finally { setBusy(false); }
  };

  return (
    <Modal
      title="Waiting for confirmation"
      subtitle="Students who asked to join a club and are waiting for the office or the club teacher."
      onClose={onClose}
      footer={<button type="button" className="btn primary" onClick={onClose}>Close</button>}
    >
      <ul className="club-list waiting-list">
        {list.items.map((r) => (
          <li key={r.id} className="club-row">
            <div className="club-name">
              <b><Person kind="student" id={r.studentId}>{r.studentName}</Person></b> <span className="mono muted">{r.rollNo}</span>
              <span className="club-what">{r.optionLabel} · {r.fieldLabel}{day(r.requestedAt) ? ` · asked ${day(r.requestedAt)}` : ""}</span>
            </div>
            {canDecide && (
              <div className="club-acts">
                <button type="button" className="btn primary sm" disabled={busy} onClick={() => setOpen({ id: r.id, mode: "confirm" })}>Confirm…</button>
                <button type="button" className="btn ghost sm" disabled={busy} onClick={() => setOpen({ id: r.id, mode: "decline" })}>Decline…</button>
              </div>
            )}
            {open?.id === r.id && (
              <div className="reasons" role="group" aria-label={open.mode === "confirm" ? "Confirm because" : "Decline because"}>
                <span className="ctl-hint">{open.mode === "confirm" ? "Confirm because" : "Decline because"}</span>
                {(open.mode === "confirm" ? CONFIRM_REASONS : DECLINE_REASONS).map((reason) => (
                  <button key={reason} type="button" className="chip" disabled={busy} onClick={() => void answer(r, open.mode, reason)}>{reason}</button>
                ))}
                <button type="button" className="chip" onClick={() => setOpen(null)}>Cancel</button>
              </div>
            )}
          </li>
        ))}
      </ul>
      <PagedEnd list={list} nothing="No one is waiting." />
    </Modal>
  );
}
