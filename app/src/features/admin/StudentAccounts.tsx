import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../../store/store";
import { useLive } from "../../data/api/live";
import { Modal } from "../../ui/Modal";
import {
  classCatalogue, issueStudentCard, listStudents, resetStudentPassword, studentCard, studentCardStatus,
  type ClassStream, type Student, type StatusFilter,
} from "../../data/api/students";
import { classGroups, classLabel, STATUS_CHOICES, statusWord } from "../students/classes";
import { PagedEnd } from "./PagedEnd";
import { StaleLine } from "./StaleLine";
import { PAGE, usePaged } from "./usePaged";
import { QrCardModal, type CardSource } from "./QrCardModal";
import { Person } from "../../shell/Person";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const sorry = (e: unknown) => (e instanceof Error ? e.message : "That did not work");

type Dialog = null | { kind: "card" | "password"; student: Student };

/**
 * The students' sign-ins, for whoever may manage them: find a student, look at
 * their QR card (it is shown again as it was made, so a lost printout needs no
 * new one), make a new password, or see the app as they do. Which buttons appear
 * follows what the signed-in person may do; none are greyed out.
 */
export function StudentAccounts() {
  const { permitted, viewAsStudent, setRoute } = useStore();
  const canAccounts = permitted("students.accounts");
  const canViewAs = permitted("impersonate");
  const [catalogue, setCatalogue] = useState<ClassStream[]>([]);
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [status, setStatus] = useState<StatusFilter>("active");
  const [dialog, setDialog] = useState<Dialog>(null);
  const [stale, setStale] = useState(false);
  const wrote = useRef(0);

  useEffect(() => { const t = setTimeout(() => setQ(typed.trim()), 250); return () => clearTimeout(t); }, [typed]);
  useEffect(() => { classCatalogue().then(setCatalogue).catch(() => setCatalogue([])); }, []);

  const list = usePaged<Student>(
    (before) => listStudents({ sectionId, q, status, before, limit: PAGE }),
    [sectionId, q, status],
  );
  useLive(["students"], () => { if (Date.now() - wrote.current > 2500) setStale(true); });
  const reload = () => { wrote.current = Date.now(); setStale(false); list.reload(); };

  const groups = classGroups(catalogue);

  return (
    <div className="tab-body">
      <div className="section-head">
        <h2>Students</h2>
        {permitted("students.view") && (
          <div className="rest muted">
            <span>Students are added on the <button className="linklike" onClick={() => setRoute("students")}>Students page</button>.</span>
          </div>
        )}
      </div>

      {stale && <StaleLine what="The students" onReload={reload} />}

      <div className="filter-bar">
        <input className="input search" type="search" placeholder="Name or roll no." aria-label="Find a student"
               value={typed} onChange={(e) => setTyped(e.target.value)} />
        <select className="input" aria-label="Class" value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
          <option value="">All classes</option>
          {groups.map((g) => (
            <optgroup key={g.label} label={g.label}>
              {g.options.map((o) => <option key={o.id} value={o.id}>{o.text}</option>)}
            </optgroup>
          ))}
        </select>
        <select className="input" aria-label="Show" value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)}>
          {STATUS_CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
      </div>

      <div className="table-wrap">
        <table className="data stacked student-accounts">
          <thead>
            <tr>
              <th>Roll no.</th><th>Name</th><th>Class</th><th>Sign-in</th>
              {canAccounts && <th><span className="sr-only">Actions</span></th>}
            </tr>
          </thead>
          <tbody>
            {list.items.map((s) => {
              const current = s.status === "ACTIVE";
              return (
                <tr key={s.id} className={current ? undefined : "is-left"}>
                  <td className="mono">{s.rollNo}</td>
                  <td className="name"><Person kind="student" id={s.id}>{s.name}</Person>{!current && <span className="pill quiet">{statusWord(s.status)}</span>}</td>
                  <td className="cls">{classLabel(s.streamCode, s.year, s.section)}</td>
                  <td className="muted">
                    {!s.account ? "Not made yet" : s.account.lastLoginAt ? `Last signed in ${day(s.account.lastLoginAt)}` : "Never signed in"}
                  </td>
                  {canAccounts && (
                    <td className="actions">
                      {current ? (
                        <div className="row-actions">
                          <button className="btn sm ghost" onClick={() => setDialog({ kind: "card", student: s })}>QR card<span className="sr-only"> for {s.name}</span></button>
                          <button className="btn sm ghost" onClick={() => setDialog({ kind: "password", student: s })}>
                            {s.account ? "Reset password" : "Make sign-in"}<span className="sr-only"> for {s.name}</span>
                          </button>
                          {canViewAs && s.account && (
                            <button className="btn sm ghost" onClick={() => void viewAsStudent(s)}>View as<span className="sr-only"> {s.name}</span></button>
                          )}
                        </div>
                      ) : <span className="muted">Sign-in is off while they are not current</span>}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <PagedEnd list={list} nothing={q ? `No student matches “${q}”.` : "No students here."} />

      {dialog?.kind === "card" && <StudentCard student={dialog.student} onChanged={reload} onClose={() => setDialog(null)} />}
      {dialog?.kind === "password" && <StudentPassword student={dialog.student} onChanged={reload} onClose={() => setDialog(null)} />}
    </div>
  );
}

function StudentCard({ student, onChanged, onClose }: { student: Student; onChanged: () => void; onClose: () => void }) {
  const id = student.id;
  const source = useMemo<CardSource>(() => ({
    status: () => studentCardStatus(id),
    view: () => studentCard(id),
    // A student's card is their one student code: it can be renewed, never left without one.
    issue: () => issueStudentCard(id),
  }), [id]);
  return (
    <QrCardModal
      title={`QR card — ${student.name}`}
      subtitle={`${student.rollNo} · ${classLabel(student.streamCode, student.year, student.section)}`}
      name={student.name}
      line={`${student.rollNo} · ${classLabel(student.streamCode, student.year, student.section)}`}
      source={source}
      onChanged={onChanged}
      onClose={onClose}
    />
  );
}

/** Make a new random password for a student: asked first by name, then shown once. */
function StudentPassword({ student, onChanged, onClose }: { student: Student; onChanged: () => void; onClose: () => void }) {
  const [made, setMade] = useState<{ username: string; password: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const first = !student.account;

  const go = async () => {
    setBusy(true); setError(null);
    try { setMade(await resetStudentPassword(student.id)); onChanged(); }
    catch (e) { setError(sorry(e)); } finally { setBusy(false); }
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(made?.password ?? ""); setCopied(true); } catch { setError("Could not copy. Write it down instead."); }
  };

  if (made) {
    return (
      <Modal
        sticky
        title={`New password — ${student.name}`}
        subtitle="Shown only now. Give it to the student; it cannot be read back."
        onClose={onClose}
        footer={(
          <>
            <button type="button" className="btn ghost" onClick={() => void copy()}>{copied ? "Copied" : "Copy"}</button>
            <button type="button" className="btn primary" onClick={onClose}>Done</button>
          </>
        )}
      >
        <dl className="secret">
          <div><dt>Sign in with</dt><dd className="mono">{made.username}</dd></div>
          <div><dt>Password</dt><dd className="mono">{made.password}</dd></div>
        </dl>
        <p className="ctl-hint">The new password is made at random, and they choose their own when they first sign in with it. They are signed out everywhere they were signed in.</p>
        {error && <div className="note bad" role="alert">{error}</div>}
      </Modal>
    );
  }
  return (
    <Modal
      title={first ? "Make a sign-in?" : "Reset password?"}
      subtitle={`${student.name} · ${student.rollNo}`}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button type="button" className="btn primary" disabled={busy} onClick={() => void go()}>{first ? "Make sign-in" : "Reset password"}</button>
        </>
      )}
    >
      <p>
        {first
          ? `${student.name} has no sign-in yet. This makes one, with a password you will see once.`
          : `This gives ${student.name} a new password, shown once. They are signed out everywhere, and the old password stops working.`}
      </p>
      {error && <div className="note bad" role="alert">{error}</div>}
    </Modal>
  );
}
