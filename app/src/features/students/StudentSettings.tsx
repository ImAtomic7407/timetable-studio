import { useEffect, useRef, useState } from "react";
import { describeRules, FIELD_LIMITS } from "@core";
import { useLive } from "../../data/api/live";
import { Icon } from "../../ui/Icon";
import {
  archiveStudentField, deleteStudentField, listStudentFields, orderStudentFields, restoreStudentField, studentFieldUsage,
  type FieldUsage, type StudentField,
} from "../../data/api/studentFields";
import { FieldModal } from "./FieldModal";
import { inOrder } from "./fields";
import { kindWord, seenBy } from "./fieldSettings";

type Props = {
  onBack: () => void;
  toast: (text: string, tone?: "ok" | "bad" | "info") => void;
};

type Dialog = null | { kind: "add" } | { kind: "edit"; field: StudentField };

const sorry = (e: unknown) => (e instanceof Error ? e.message : "That did not work");

/**
 * Student settings: the details every student carries, and the clubs they can join.
 * A field added here appears on the student form and, if chosen, as a column of the
 * list. Nothing is deleted from here that holds answers: a field is archived, its
 * answers are kept, and it can be brought back.
 */
export function StudentSettings({ onBack, toast }: Props) {
  const [fields, setFields] = useState<StudentField[] | null>(null);
  const [archived, setArchived] = useState<StudentField[]>([]);
  const [usage, setUsage] = useState<Record<string, FieldUsage>>({});
  const [failed, setFailed] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const headRef = useRef<HTMLHeadingElement>(null);

  const load = () => {
    Promise.all([listStudentFields(), listStudentFields(true)])
      .then(async ([active, gone]) => {
        setFields(inOrder(active)); setArchived(inOrder(gone.filter((f) => f.archived))); setFailed(false);
        const got = await Promise.all([...active, ...gone.filter((f) => f.archived)].map((f) => studentFieldUsage(f.id).then((u) => [f.id, u] as const).catch(() => null)));
        setUsage(Object.fromEntries(got.filter((x): x is readonly [string, FieldUsage] => x !== null)));
      })
      .catch(() => setFailed(true));
  };
  useEffect(load, []);
  useLive(["student-fields"], load);
  useEffect(() => { headRef.current?.focus(); }, []);

  const act = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try { await work(); toast(done, "ok"); load(); } catch (e) { toast(sorry(e), "bad"); } finally { setBusy(false); }
  };

  const move = (i: number, by: -1 | 1) => {
    if (!fields) return;
    const next = [...fields];
    const [x] = next.splice(i, 1);
    next.splice(i + by, 0, x);
    setFields(next);
    void act(() => orderStudentFields(next.map((f) => f.id)), `${x.label} moved ${by < 0 ? "up" : "down"}`);
  };

  const count = fields?.length ?? 0;
  const columns = fields?.filter((f) => f.showInList).length ?? 0;

  return (
    <div className="page scroll">
      <div className="page-head">
        <div>
          <button type="button" className="btn ghost sm back" onClick={onBack}><span className="flip"><Icon name="chevron" size={13} /></span> Students</button>
          <h1 ref={headRef} tabIndex={-1}>Student settings</h1>
        </div>
        <div className="page-head-tools">
          <button type="button" className="btn primary" disabled={count >= FIELD_LIMITS.activeFields} onClick={() => setDialog({ kind: "add" })}><Icon name="plus" size={14} /> Add a field</button>
        </div>
      </div>

      {failed && <p className="note bad" role="alert">Could not load the fields. <button className="btn sm" onClick={load}>Try again</button></p>}

      <div className="section-head"><h2>Fields</h2>
        {fields && <span className="muted">{count} of {FIELD_LIMITS.activeFields} · {columns} of {FIELD_LIMITS.listColumns} list columns used</span>}
      </div>

      <div className="table-wrap fields-wrap">
        <table className="data fields-table">
          <caption className="sr-only">Student fields, in the order they appear</caption>
          <thead>
            <tr><th>Name</th><th>What it accepts</th><th>In the list</th><th>Who sees it</th><th>Must be filled</th><th>Filled in</th><th><span className="sr-only">Actions</span></th></tr>
          </thead>
          <tbody>
            {(fields ?? []).map((f, i) => {
              const u = usage[f.id];
              return (
                <tr key={f.id}>
                  <td className="name" data-label="Name">
                    <b>{f.label}</b>{" "}{f.builtIn && <span className="pill quiet">Built in</span>}
                    <span className="sub">{kindWord(f.kind)}</span>
                  </td>
                  <td data-label="What it accepts" className="rules-text">{describeRules(f)}</td>
                  <td data-label="In the list">{f.showInList ? "Yes" : <span className="muted">No</span>}</td>
                  <td data-label="Who sees it">{seenBy(f)}</td>
                  <td data-label="Must be filled">{f.required ? "Yes" : <span className="muted">No</span>}</td>
                  <td data-label="Filled in" className="mono">
                    {u ? u.filled : "…"}
                    {u && u.misfits > 0 && <span className="sub bad-text">{u.misfits} no longer fit the rule</span>}
                  </td>
                  <td className="actions">
                    <div className="row-actions">
                      <button type="button" className="btn sm" disabled={busy} onClick={() => setDialog({ kind: "edit", field: f })}>Change<span className="sr-only"> {f.label}</span></button>
                      <button type="button" className="btn sm ghost icon-only" aria-label={`Move ${f.label} up`} disabled={busy || i === 0} onClick={() => move(i, -1)}><span className="up"><Icon name="chevron" size={13} /></span></button>
                      <button type="button" className="btn sm ghost icon-only" aria-label={`Move ${f.label} down`} disabled={busy || i === count - 1} onClick={() => move(i, 1)}><span className="dn"><Icon name="chevron" size={13} /></span></button>
                      {!f.builtIn && (
                        <button type="button" className="btn sm ghost" disabled={busy} onClick={() => void act(() => archiveStudentField(f.id), `${f.label} archived. Its answers are kept.`)}>Archive<span className="sr-only"> {f.label}</span></button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {fields === null && !failed && <p className="muted pad">Loading…</p>}
      </div>

      {archived.length > 0 && (
        <details className="archived-fields">
          <summary>Archived fields ({archived.length})</summary>
          <p className="ctl-hint">Not on the form or in the list. Their answers are kept, and bringing a field back shows them again.</p>
          <ul>
            {archived.map((f) => (
              <li key={f.id}>
                <span><b>{f.label}</b> <span className="muted">{kindWord(f.kind)}{usage[f.id] ? ` · ${usage[f.id].filled} filled in` : ""}</span></span>
                <span className="row-actions">
                  <button type="button" className="btn sm" disabled={busy} onClick={() => void act(() => restoreStudentField(f.id), `${f.label} is back`)}>Bring back<span className="sr-only"> {f.label}</span></button>
                  {usage[f.id]?.filled === 0 && (
                    <button type="button" className="btn sm ghost" disabled={busy} onClick={() => void act(() => deleteStudentField(f.id), `${f.label} deleted`)}>Delete<span className="sr-only"> {f.label}</span></button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <p className="page-note">Roll numbers, names and classes are not fields: they are made and kept by the system. Answers to private fields are shown only to those who may see contact details. The audit log records that a field was changed, never what a student answered.</p>

      {dialog?.kind === "add" && fields && (
        <FieldModal fields={fields} onSaved={() => { setDialog(null); load(); }} onClose={() => setDialog(null)} toast={toast} />
      )}
      {dialog?.kind === "edit" && fields && (
        <FieldModal field={dialog.field} fields={fields} usage={usage[dialog.field.id]} onSaved={() => { setDialog(null); load(); }} onClose={() => setDialog(null)} toast={toast} />
      )}
    </div>
  );
}
