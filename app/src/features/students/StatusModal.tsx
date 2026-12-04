import { useState } from "react";
import { Modal } from "../../ui/Modal";
import { setStudentStatus, type ClassStream, type Student, type StudentStatus } from "../../data/api/students";
import { classLabel, lettersFor, locate, statusWord, todayIso } from "./classes";

const sorry = (e: unknown) => (e instanceof Error ? e.message : "That did not work");

/**
 * Say a student has left or passed out (with the day and, if known, why), or
 * bring them back. Their record stays: only their status changes, and their
 * sign-in stops while they are not current. Bringing someone back asks which
 * class they return to, because their old class may have changed.
 */
export function StatusModal({ student, catalogue, onSaved, onClose, toast }: {
  student: Student;
  catalogue: ClassStream[];
  onSaved: (row: Student) => void;
  onClose: () => void;
  toast: (text: string, tone?: "ok" | "bad" | "info") => void;
}) {
  const returning = student.status !== "ACTIVE";
  const [to, setTo] = useState<StudentStatus>(returning ? "ACTIVE" : "LEFT");
  const [on, setOn] = useState(todayIso());
  const [reason, setReason] = useState("");
  const [sectionId, setSectionId] = useState(student.sectionId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const here = locate(catalogue, student.sectionId);
  const letters = lettersFor(catalogue, student.streamCode, student.year, student.sectionId);
  const choices: { value: StudentStatus; label: string }[] = returning
    ? [{ value: "ACTIVE", label: "Back as a current student" }]
    : [{ value: "LEFT", label: "Left the college" }, { value: "PASSED_OUT", label: "Passed out" }];

  const save = async () => {
    setError(null);
    if (!on) return setError("Choose the day.");
    if (to === "ACTIVE" && !sectionId) return setError("Choose the class they return to.");
    setBusy(true);
    try {
      const row = await setStudentStatus(student.id, {
        status: to, on, reason: reason.trim() || undefined, sectionId: to === "ACTIVE" ? sectionId : undefined,
      });
      toast(to === "ACTIVE" ? `${row.name} is back` : `${row.name}: ${statusWord(to).toLowerCase()}`, "ok");
      onSaved(row);
    } catch (e) { setError(sorry(e)); setBusy(false); }
  };

  return (
    <Modal
      title={returning ? "Bring back" : "Left or passed out"}
      subtitle={`${student.name} · ${student.rollNo} · ${here ? classLabel(here.stream, here.year, here.letter) : "no class"}`}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>Cancel</button>
          <button type="submit" form="status-form" className="btn primary" disabled={busy}>Save</button>
        </>
      )}
    >
      <form id="status-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="form-grid">
          <label className="field"><span>What happened</span>
            <select value={to} onChange={(e) => setTo(e.target.value as StudentStatus)} disabled={choices.length === 1}>
              {choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </label>
          <label className="field"><span>On</span>
            <input type="date" required value={on} max={todayIso()} onChange={(e) => setOn(e.target.value)} />
          </label>
          {to === "ACTIVE" && (
            <label className="field"><span>Class they return to</span>
              <select required value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
                <option value="">Choose…</option>
                {letters.map((l) => <option key={l.id} value={l.id}>{classLabel(student.streamCode, student.year, l.label)}</option>)}
              </select>
            </label>
          )}
          <label className="field"><span>Reason (optional)</span>
            <input maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
        </div>
        <p className="ctl-hint">
          {to === "ACTIVE"
            ? "They are listed with their class again, and a sign-in can be made for them."
            : "They stay in the records and drop out of the class lists. Their sign-in stops until they are brought back."}
        </p>
        {error && <div className="note bad" role="alert">{error}</div>}
      </form>
    </Modal>
  );
}
