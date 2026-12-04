import { useEffect, useMemo, useState } from "react";
import { useStore } from "../../store/store";
import { Modal } from "../../ui/Modal";
import type { Teacher } from "../../domain/types";
import { isBackendDomain } from "../../data/domains/registry";
import { AddLeaveModal } from "../ops/LeavePage";
import { apiRequest } from "../../data/api/apiClient";
import { asRealTeacher, pickable, takenBy, type ListTeacher } from "./standIn";
import { Person } from "../../shell/Person";

export function TeachersPage() {
  const { snap, activeTimetable, saveEntity, permitted, toast } = useStore();
  const [onLeave, setOnLeave] = useState<Teacher | null>(null);
  const [editing, setEditing] = useState<Teacher | null>(null);
  const [q, setQ] = useState("");
  // On the server, a stand-in becomes a real person by picking them from the teacher list.
  const [list, setList] = useState<ListTeacher[] | "loading" | "failed" | null>(null);
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  const onServer = isBackendDomain("timetables");
  const wasStandIn = !!editing && !!snap?.teachers.find((t) => t.id === editing.id)?.pool;
  const choosing = onServer && wasStandIn && !editing?.pool;

  useEffect(() => {
    if (!choosing || list !== null) return;
    setList("loading");
    apiRequest<ListTeacher[]>("/api/teachers").then(setList).catch(() => setList("failed"));
  }, [choosing, list]);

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

  const choices = Array.isArray(list) && editing ? pickable(list, snap.teachers, editing.id) : [];
  const chosen = choices.find((p) => p.id === pick);
  const close = () => { setEditing(null); setPick(""); setList(null); };
  const submit = async () => {
    if (!editing) return;
    if (!choosing) { save(editing); close(); return; }
    if (!chosen) return;
    setBusy(true);
    try {
      // First point the stand-in's classes at the person, then show their name in the timetable.
      await apiRequest(`/api/teachers/${chosen.id}/keys`, { method: "PUT", body: JSON.stringify({ key: editing.id }) });
      await save(takenBy(editing, chosen));
      toast(`${chosen.name} now takes ${editing.name}'s classes`, "ok");
      close();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "bad");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page scroll">
      <h1>Teachers</h1>

      <div className="section-head">
        <h2>{rows.length} of {snap.teachers.length}</h2>
        <div className="rest">
          <input className="input search" type="search" placeholder="Search name or department"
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
                  <td className="name"><Person kind="teacher" id={t.id}>{t.name}</Person></td>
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
               onClose={close}
               footer={
                 <>
                   <button className="btn ghost" onClick={close}>Cancel</button>
                   <button className="btn primary" disabled={busy || (choosing && !chosen)} onClick={submit}>
                     {busy ? "Saving…" : "Save"}
                   </button>
                 </>
               }>
          {choosing ? (
            <label className="field"><span>Who takes these classes?</span>
              <select value={pick} disabled={!Array.isArray(list) || !choices.length} onChange={(e) => setPick(e.target.value)}>
                <option value="">
                  {list === "loading" ? "Loading the teacher list…"
                    : list === "failed" ? "Could not load the teacher list"
                    : choices.length ? "Choose a teacher" : "Nobody left to choose"}
                </option>
                {choices.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.employeeCode}</option>)}
              </select>
              <small>
                {Array.isArray(list) && !choices.length
                  ? "Everyone on the teacher list already has classes in this timetable. Add the new teacher to the list first."
                  : `${editing.name}'s classes go to this person. Someone new? Add them to the teacher list first.`}
              </small>
            </label>
          ) : (
            <label className="field"><span>Name</span>
              <input value={editing.name} onChange={(e) => {
                // Without the server, naming a stand-in ("English Dept" → "Ms. Sanha") means a real
                // person now takes those classes, so she is checked like everyone else.
                const renamed = { ...editing, name: e.target.value };
                const before = snap.teachers.find((t) => t.id === editing.id);
                setEditing(!onServer && editing.pool && before?.pool && editing.name === before.name ? asRealTeacher(renamed) : renamed);
              }} /></label>
          )}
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
