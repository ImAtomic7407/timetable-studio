import { useState } from "react";
import { importStudents } from "../../data/api/students";
import { Modal } from "../../ui/Modal";
import { asLine, parseList } from "./parseList";

type Skipped = { row: number; rollNo: string; reason: string };

const sorry = (e: unknown) => (e instanceof Error ? e.message : "That did not work");

/**
 * Add a whole class at once from a list pasted out of a sheet. The system gives
 * each student their roll number, in the order of the list; what could not go in
 * is listed, and only those lines stay in the box.
 */
export function ClassListModal({ onDone, onClose, toast }: {
  onDone: () => void;
  onClose: () => void;
  toast: (text: string, tone?: "ok" | "bad" | "info") => void;
}) {
  const [raw, setRaw] = useState("");
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState<Skipped[]>([]);
  const [sameName, setSameName] = useState(false);
  const parsed = parseList(raw);

  const send = async () => {
    setBusy(true);
    try {
      const out = await importStudents(parsed.rows, { allowSameName: sameName });
      if (out.added) onDone();
      const first = out.made[0]?.rollNo;
      const last = out.made[out.made.length - 1]?.rollNo;
      const given = out.added ? ` (roll numbers ${first}${last && last !== first ? ` to ${last}` : ""})` : "";
      if (out.skipped.length === 0) { toast(`${out.added} ${out.added === 1 ? "student" : "students"} added${given}`, "ok"); onClose(); return; }
      toast(`${out.added} added${given}, ${out.skipped.length} left out`, "info");
      setLeft(out.skipped);
      setRaw(out.skipped.map((s) => parsed.rows[s.row - 1]).filter(Boolean).map(asLine).join("\n"));
    } catch (e) { toast(sorry(e), "bad"); } finally { setBusy(false); }
  };

  return (
    <Modal
      title="Add a class list"
      subtitle="One student a line: name, stream, year, class letter. The roll numbers are made for you."
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn ghost" onClick={onClose}>{left.length ? "Close" : "Cancel"}</button>
          <button type="button" className="btn primary" disabled={busy || parsed.rows.length === 0} onClick={() => void send()}>
            {left.length ? "Try these again" : `Add ${parsed.rows.length || ""} ${parsed.rows.length === 1 ? "student" : "students"}`}
          </button>
        </>
      )}
    >
      {left.length > 0 && (
        <>
          <p className="muted">These were left out. Fix them in the box and try again.</p>
          <ul className="problems">{left.slice(0, 8).map((l) => <li key={l.row}>Line {l.row}: {l.reason}</li>)}</ul>
        </>
      )}
      <label className="field">
        <span>The list</span>
        <textarea className="paste" value={raw} spellCheck={false}
                  onChange={(e) => { setRaw(e.target.value); setLeft([]); }}
                  placeholder={"Asha Kumari, BCA, 1, A\nRavi Singh, BCA, 1, A, 98765 43210, ravi@example.com"} />
        <p className="ctl-hint">After the class letter you can add, in this order: the student's phone, email, father's phone, mother's phone and blood group.</p>
      </label>
      <label className="check">
        <input type="checkbox" checked={sameName} onChange={(e) => setSameName(e.target.checked)} />
        <span>Add a student even when the same name is already in that class</span>
      </label>
      {parsed.problems.length > 0 && (
        <ul className="problems">{parsed.problems.slice(0, 5).map((p) => <li key={p.line}>Line {p.line}: {p.reason}</li>)}</ul>
      )}
    </Modal>
  );
}
