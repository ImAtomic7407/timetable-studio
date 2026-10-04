import { useState } from "react";
import { useStore } from "../../store/store";
import { Modal } from "../../ui/Modal";
import type { Subject } from "../../domain/types";

export function SubjectsPage() {
  const { snap, saveEntity, permitted } = useStore();
  const [editing, setEditing] = useState<Subject | null>(null);
  const [q, setQ] = useState("");
  if (!snap) return null;
  const canEdit = permitted("curriculum.manage");

  const rows = snap.subjects.filter((s) =>
    (s.name + s.code + s.programs.join(" ")).toLowerCase().includes(q.toLowerCase()));

  const save = (next: Subject) => {
    const exists = snap.subjects.some((s) => s.id === next.id);
    saveEntity("subjects",
      exists ? snap.subjects.map((s) => (s.id === next.id ? next : s)) : [...snap.subjects, next],
      "curriculum.subject", `Saved ${next.name}`);
  };

  const blank = (): Subject => ({
    id: `sub_${Math.random().toString(36).slice(2, 8)}`,
    name: "", code: "", kind: "theory", programs: [], weeklyCount: 3, eligibleTeacherIds: [],
  });

  return (
    <div className="page scroll">
      <h1>Subjects</h1>
      <p className="lede">The catalogue the grid draws from. Weekly count here is the default; a section can
        override it under Per-class subjects.</p>

      <div className="section-head">
        <h2>{rows.length} of {snap.subjects.length}</h2>
        <div className="rest">
          <input className="input search" placeholder="Search"
                 value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="btn primary" disabled={!canEdit} onClick={() => setEditing(blank())}>Add subject</button>
        </div>
      </div>

      <div className="table-wrap">
        <table className="data">
          <thead><tr><th>Subject</th><th>Code</th><th>Type</th><th>Streams</th><th>Per week</th><th>Eligible</th><th /></tr></thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.id}>
                <td className="name">{s.name}</td>
                <td className="mono">{s.code}</td>
                <td><span className={`pill ${s.kind === "lab" ? "lab" : s.kind === "fixed" ? "fixed" : ""}`}>{s.kind}</span></td>
                <td className="muted">{s.programs.join(", ") || "—"}</td>
                <td className="mono">{s.weeklyCount}</td>
                <td className="mono">{s.eligibleTeacherIds.length || "any"}</td>
                <td className="actions">
                  <button className="btn sm" disabled={!canEdit} onClick={() => setEditing(s)}>Edit</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing && (
        <Modal title={editing.name || "New subject"} onClose={() => setEditing(null)}
               footer={
                 <>
                   <button className="btn ghost" onClick={() => setEditing(null)}>Cancel</button>
                   <button className="btn primary" onClick={() => { save(editing); setEditing(null); }}>Save</button>
                 </>
               }>
          <label className="field"><span>Name</span>
            <input autoFocus value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></label>
          <div className="row">
            <label className="field"><span>Code</span>
              <input value={editing.code} onChange={(e) => setEditing({ ...editing, code: e.target.value.toUpperCase() })} /></label>
            <label className="field"><span>Type</span>
              <select value={editing.kind} onChange={(e) => setEditing({ ...editing, kind: e.target.value as Subject["kind"] })}>
                <option value="theory">Theory</option><option value="lab">Lab</option><option value="fixed">Fixed</option>
              </select></label>
            <label className="field"><span>Per week</span>
              <input type="number" min={0} max={10} value={editing.weeklyCount}
                     onChange={(e) => setEditing({ ...editing, weeklyCount: Number(e.target.value) })} /></label>
          </div>
          <div className="field">
            <span>Streams</span>
            <div className="chips">
              {snap.streams.map((st) => {
                const on = editing.programs.includes(st.name);
                return (
                  <button key={st.id} className="chip" aria-pressed={on}
                          onClick={() => setEditing({
                            ...editing,
                            programs: on ? editing.programs.filter((p) => p !== st.name) : [...editing.programs, st.name],
                          })}>{st.name}</button>
                );
              })}
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
