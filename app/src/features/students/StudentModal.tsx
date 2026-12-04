import { useState } from "react";
import { Modal } from "../../ui/Modal";
import {
  addStudent, editStudent, DETAIL_KEYS, type ClassStream, type Student, type StudentDetails,
} from "../../data/api/students";
import { joinedYearFor, lettersFor, sessionYear, todayIso, yearsFor, type Filter } from "./classes";
import { DetailsFieldset, detailsDraft, type DetailsDraft } from "./DetailsFieldset";
import { readRollNo } from "./rollNo";
import type { StudentField } from "../../data/api/studentFields";
import { FieldControl } from "./FieldControl";
import { ClubsBlock } from "./ClubsBlock";
import { StudentPhoto } from "./StudentPhoto";
import { clubFields, draftsFor, formFields, valuesToSend, type Drafts } from "./fields";

type Draft = DetailsDraft & { name: string; stream: string; year: string; sectionId: string; joined: string };

const sorry = (e: unknown) => (e instanceof Error ? e.message : "That did not work");

type Props = {
  /** The student being changed; none when adding. */
  student?: Student;
  catalogue: ClassStream[];
  /** What the page's headings have chosen, offered first when adding. */
  start: Filter;
  /** Whether this person may see and keep contact details. */
  canContacts: boolean;
  /** The fields staff added in the student settings, active and archived. */
  fields: StudentField[];
  /** Whether this person may confirm, decline and end clubs. */
  canMemberships: boolean;
  /** After a club was asked for, confirmed, declined or ended: the page reloads what it shows. */
  onClubsChanged: () => void;
  /** Look only: for those who may see a student's details but not change them. */
  readOnly?: boolean;
  /** After a change: the page puts the row back and closes this. */
  onSaved: (row: Student) => void;
  /** After an add: the page reloads its list; this stays open to show the new roll number. */
  onAdded: () => void;
  onClose: () => void;
  toast: (text: string, tone?: "ok" | "bad" | "info") => void;
};

/**
 * Add one student, or change one. No roll number is typed: the system makes it from
 * the year joined and the stream, and shows it once the student is saved. When
 * changing, the roll number is shown and never editable; everything else can change.
 * The class is chosen stream first, then year, then a letter from the ones that
 * exist for that stream and year, so nobody can be put in a class that is not there.
 */
export function StudentModal({ student, catalogue, start, canContacts, fields, canMemberships, onClubsChanged, readOnly = false, onSaved, onAdded, onClose, toast }: Props) {
  const session = sessionYear(todayIso());
  const fresh = (stream: string, year: number, sectionId: string): Draft => ({
    name: "", stream, year: String(year), sectionId, joined: String(joinedYearFor(session, year)), ...detailsDraft(null),
  });
  const first = (): Draft => {
    if (student) {
      return {
        name: student.name, stream: student.streamCode, year: String(student.year), sectionId: student.sectionId,
        joined: String(student.admissionYear), ...detailsDraft(student.details),
      };
    }
    const stream = start.stream || catalogue[0]?.code || "";
    const year = start.year ?? yearsFor(catalogue, stream)[0] ?? 1;
    const letter = lettersFor(catalogue, stream, year).find((l) => l.label === start.section);
    return fresh(stream, year, letter?.id ?? "");
  };

  const [d, setD] = useState<Draft>(first);
  const asked = formFields(fields, canContacts);
  const clubs = clubFields(fields, canContacts);
  const [answers, setAnswers] = useState<Drafts>(() => draftsFor(asked, student));
  /** Until the year joined is touched it follows the year of study. */
  const [joinedTouched, setJoinedTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<Student | null>(null);

  const joinedAs = student ? (() => { const r = readRollNo(student.rollNo); return r.kind === "ok" ? r.stream : ""; })() : "";
  const years = yearsFor(catalogue, d.stream);
  const letters = lettersFor(catalogue, d.stream, Number(d.year), student?.sectionId);
  const joinedChoices = Array.from({ length: 8 }, (_, i) => session + 1 - i);
  const off = readOnly || busy;

  const pickStream = (stream: string) => {
    const ys = yearsFor(catalogue, stream);
    const year = ys.includes(Number(d.year)) ? Number(d.year) : ys[0] ?? 1;
    setD({ ...d, stream, year: String(year), sectionId: "", joined: joinedTouched || student ? d.joined : String(joinedYearFor(session, year)) });
  };
  const pickYear = (year: string) => setD({ ...d, year, sectionId: "", joined: joinedTouched || student ? d.joined : String(joinedYearFor(session, Number(year))) });
  const text = (key: keyof Draft) => (e: { target: { value: string } }) => setD({ ...d, [key]: e.target.value });

  const save = async () => {
    setError(null);
    if (!d.name.trim()) return setError("Write the student's name.");
    if (!d.sectionId) return setError("Choose the class letter.");
    const sent = valuesToSend(asked, answers, student);
    if ("error" in sent) return setError(sent.error);
    setBusy(true);
    try {
      if (!student) {
        const filled: Partial<StudentDetails> = {};
        if (canContacts) for (const k of DETAIL_KEYS) if (d[k].trim()) filled[k] = d[k].trim();
        const row = await addStudent({ name: d.name.trim(), sectionId: d.sectionId, admissionYear: Number(d.joined), ...filled, fields: sent.values });
        toast(`${row.name} added as ${row.rollNo}`, "ok");
        setMade(row); setBusy(false); onAdded();
        return;
      }
      // Only what was changed goes to the server; a blank one clears the detail.
      const was = first();
      const changed: Partial<StudentDetails> = {};
      if (canContacts) for (const k of DETAIL_KEYS) if (d[k].trim() !== was[k].trim()) changed[k] = d[k].trim();
      const row = await editStudent(student.id, { name: d.name.trim(), sectionId: d.sectionId, ...changed, ...(Object.keys(sent.values).length ? { fields: sent.values } : {}) });
      toast(`${row.name} saved`, "ok");
      onSaved(row);
    } catch (e) { setError(sorry(e)); setBusy(false); }
  };

  const another = () => {
    setMade(null); setError(null); setJoinedTouched(false);
    setD(fresh(d.stream, Number(d.year), d.sectionId));
    setAnswers(draftsFor(asked));
  };

  if (made) {
    const read = readRollNo(made.rollNo);
    return (
      <Modal
        title="Student added"
        onClose={onClose}
        footer={(
          <>
            <button type="button" className="btn ghost" onClick={another}>Add another</button>
            <button type="button" className="btn primary" onClick={onClose}>Done</button>
          </>
        )}
      >
        <div className="made-roll" role="status">
          <p className="made-name">{made.name}</p>
          <p className="made-no mono">{made.rollNo}</p>
          <p className="ctl-hint">{read.kind === "ok" ? read.line : ""} · {made.streamCode} year {made.year} section {made.section}</p>
        </div>
        <p className="muted">The roll number was made by the system. It is on the student's page and never changes.</p>
      </Modal>
    );
  }

  return (
    <Modal
      title={readOnly ? "Student details" : student ? "Change a student" : "Add a student"}
      subtitle={student && !readOnly ? "Anything here can be changed except the roll number. Moving a student to another class is kept in the audit log." : undefined}
      onClose={onClose}
      footer={readOnly ? (
        <button type="button" className="btn primary" onClick={onClose}>Close</button>
      ) : (
        <>
          <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>Cancel</button>
          <button type="submit" form="student-form" className="btn primary" disabled={busy}>{student ? "Save" : "Add"}</button>
        </>
      )}
    >
      <form id="student-form" onSubmit={(e) => { e.preventDefault(); if (!readOnly) void save(); }}>
        {student && (
          <p className="roll-fixed">
            <span className="mono">{student.rollNo}</span>
            <span className="ctl-hint">Roll no. · made by the system when they joined, and never changes</span>
            {joinedAs && joinedAs !== d.stream && (
              <span className="ctl-hint">They joined as {joinedAs}, so the roll no. keeps {joinedAs}; they are in {d.stream} now.</span>
            )}
          </p>
        )}
        <div className="form-grid">
          <label className="field"><span>Name</span>
            <input required maxLength={120} disabled={off} value={d.name} onChange={text("name")} />
          </label>
          <label className="field"><span>Stream</span>
            <select required disabled={off} value={d.stream} onChange={(e) => pickStream(e.target.value)}>
              {catalogue.map((s) => <option key={s.code} value={s.code}>{s.name && s.name !== s.code ? `${s.code} · ${s.name}` : s.code}</option>)}
            </select>
          </label>
          <label className="field"><span>Year</span>
            <select disabled={off} value={d.year} onChange={(e) => pickYear(e.target.value)}>
              {years.map((y) => <option key={y} value={y}>Year {y}</option>)}
            </select>
          </label>
          <label className="field"><span>Section</span>
            <select required disabled={off} value={d.sectionId} onChange={text("sectionId")}>
              <option value="">Choose…</option>
              {letters.map((l) => <option key={l.id} value={l.id}>{l.label}{l.retired ? " (no longer in the timetable)" : ""}</option>)}
            </select>
            {letters.length === 0 && <p className="ctl-hint">There are no classes for {d.stream} year {d.year} in the timetable yet.</p>}
          </label>
          {!student && (
            <label className="field"><span>Year joined</span>
              <select disabled={off} value={d.joined} onChange={(e) => { setJoinedTouched(true); setD({ ...d, joined: e.target.value }); }}>
                {joinedChoices.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
              <p className="ctl-hint">Goes into the roll number. Filled in from the year of study; change it if they joined in another year.</p>
            </label>
          )}
        </div>

        {!student && d.stream && (
          <p className="roll-preview" aria-live="polite">
            Roll no. will start <span className="mono">{String(d.joined).slice(-2)}{d.stream}</span>
            <span className="ctl-hint">Year joined, then {d.stream}, then the next number. The system adds the number when you press Add.</span>
          </p>
        )}

        {canContacts && <DetailsFieldset d={d} off={off} onChange={(k, v) => setD({ ...d, [k]: v })} />}
        {canContacts && student && <StudentPhoto studentId={student.id} studentName={student.name} readOnly={readOnly} toast={toast} />}
        {asked.length > 0 && (
          <fieldset className="form-group">
            <legend>More about the student</legend>
            <div className="form-grid">
              {asked.map((f) => (
                <FieldControl key={f.id} field={f} value={answers[f.id] ?? ""} disabled={off} onChange={(v) => setAnswers({ ...answers, [f.id]: v })} />
              ))}
            </div>
          </fieldset>
        )}
        {error && <div className="note bad" role="alert">{error}</div>}
      </form>
      {student && clubs.length > 0 && (
        <ClubsBlock student={student} clubs={clubs} canRequest={!readOnly} canDecide={canMemberships} onChanged={onClubsChanged} toast={toast} />
      )}
    </Modal>
  );
}
