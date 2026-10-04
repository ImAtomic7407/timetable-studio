import { useMemo, useState } from "react";
import { useStore } from "../../store/store";
import { Modal } from "../../ui/Modal";
import type { Teacher } from "../../domain/types";
import { isBackendDomain } from "../../data/domains/registry";
import { AddLeaveModal } from "../ops/LeavePage";

export function TeachersPage() {
  const { snap, activeTimetable, saveEntity, permitted, toast } = useStore();
  const [onLeave, setOnLeave] = useState<Teacher | null>(null);
  const [editing, setEditing] = useState<Teacher | null>(null);
  const [q, setQ] = useState("");

  const load = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of Object.values(activeTimetable?.cells ?? {}))
      if (c.subjectId && c.teacherId) m.set(c.teacherId, (m.get(c.teacherId) ?? 0) + 1);
    return m;
  }, [activeTimetable]);

  if (!snap) return null;
  const canEdit = permitted("people.manage");
  const canLeave = isBackendDomain("auth") && permitted("leave.approve");
  const rows = snap.teachers.filter((t) =>
    (t.name + t.department).toLowerCase().includes(q.toLowerCase()));

  const save = (next: Teacher) =>
    saveEntity("teachers", snap.teachers.map((t) => (t.id === next.id ? next : t)),
      "people.update", `Updated ${next.name}`);

  return (
    <div className="page scroll">
      <h1>Teachers</h1>
      <p className="lede">
        43 staff, read out of the live semester. Weekly load is counted from the timetable you have open,
        so it moves as you edit.
      </p>

      <div className="section-head">
        <h2>{rows.length} of {snap.teachers.length}</h2>
        <div className="rest">
          <input className="input" style={{ width: 240 }} placeholder="Search name or department"
                 value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>

      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr><th>Name</th><th>Department</th><th>Email</th><th>Per day</th><th>Per week</th><th>Load now</th><th /></tr>
          </thead>
          <tbody>
            {rows.map((t) => {
              const now = load.get(t.id) ?? 0;
              return (
                <tr key={t.id}>
                  <td className="name">{t.name}</td>
                  <td>{t.department}</td>
                  <td className="mono muted">{t.email}</td>
                  <td className="mono">{t.maxPerDay}</td>
                  <td className="mono">{t.maxPerWeek}</td>
                  <td className="mono" style={{ color: now > t.maxPerWeek ? "var(--danger)" : undefined }}>
                    {now}
                  </td>
                  <td className="actions">
                    {canLeave && <button className="btn ghost sm" onClick={() => setOnLeave(t)}>Add leave</button>}
                    {canEdit && <button className="btn sm" onClick={() => setEditing(t)}>Edit</button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {onLeave && (
        <AddLeaveModal teachers={[{ key: onLeave.id, name: onLeave.name }]} teacherKey={onLeave.id}
                       onClose={() => setOnLeave(null)}
                       onAdded={(l) => { setOnLeave(null); toast(`Leave added for ${l.teacherName}`, "ok"); }} />
      )}

      {editing && (
        <Modal title={editing.name} subtitle="Profile and load caps"
               onClose={() => setEditing(null)}
               footer={
                 <>
                   <button className="btn ghost" onClick={() => setEditing(null)}>Cancel</button>
                   <button className="btn primary" onClick={() => { save(editing); setEditing(null); }}>Save</button>
                 </>
               }>
          <label className="field"><span>Name</span>
            <input value={editing.name} onChange={(e) => {
              // Naming a stand-in ("English Dept" → "Ms. Saanvi") means a real person now
              // takes those classes, so she is checked like everyone else.
              const renamed = { ...editing, name: e.target.value };
              const before = snap.teachers.find((t) => t.id === editing.id);
              setEditing(editing.pool && before?.pool && editing.name === before.name ? asRealTeacher(renamed) : renamed);
            }} /></label>
          <label className="check">
            <input type="checkbox" checked={!!editing.pool}
                   onChange={(e) => setEditing(e.target.checked ? { ...editing, pool: true } : asRealTeacher(editing))} />
            <span>Stands in for another department. Never checked for double-booking or load, and never asked to cover.</span>
          </label>
          <div className="row">
            <label className="field"><span>Department</span>
              <input value={editing.department} onChange={(e) => setEditing({ ...editing, department: e.target.value })} /></label>
            <label className="field"><span>Email</span>
              <input value={editing.email} onChange={(e) => setEditing({ ...editing, email: e.target.value })} /></label>
          </div>
          <div className="row">
            <label className="field"><span>Max periods per day</span>
              <input type="number" min={1} max={5} value={editing.maxPerDay}
                     onChange={(e) => setEditing({ ...editing, maxPerDay: Number(e.target.value) })} /></label>
            <label className="field"><span>Max periods per week</span>
              <input type="number" min={1} max={30} value={editing.maxPerWeek}
                     onChange={(e) => setEditing({ ...editing, maxPerWeek: Number(e.target.value) })} /></label>
          </div>
          <label className="field"><span>Note</span>
            <textarea value={editing.note} onChange={(e) => setEditing({ ...editing, note: e.target.value })} /></label>
        </Modal>
      )}
    </div>
  );
}

/** A stand-in's caps are "no limit" (99 a day, 999 a week); a real teacher gets the usual ones. */
function asRealTeacher(t: Teacher): Teacher {
  return {
    ...t,
    pool: false,
    maxPerDay: t.maxPerDay > 5 && t.maxPerWeek > 30 ? 4 : t.maxPerDay,
    maxPerWeek: t.maxPerWeek > 30 ? 24 : t.maxPerWeek,
  };
}
