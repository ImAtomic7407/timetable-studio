import { useStore } from "../../store/store";

export function StreamsPage() {
  const { snap, saveEntity, permitted } = useStore();
  if (!snap) return null;
  const canEdit = permitted("curriculum.manage");

  const patch = (id: string, p: Partial<(typeof snap.streams)[number]>) =>
    saveEntity("streams", snap.streams.map((s) => (s.id === id ? { ...s, ...p } : s)),
      "curriculum.stream", `Updated stream ${id}`);

  return (
    <div className="page scroll">
      <h1>Streams</h1>

      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr><th>In this draft</th><th>Stream</th><th>Code</th><th>Sections</th><th>Manager</th><th>Periods / day</th><th>Days / week</th><th>Note</th></tr>
          </thead>
          <tbody>
            {snap.streams.map((s) => {
              const sections = snap.sections.filter((x) => x.program === s.name);
              return (
                <tr key={s.id} style={s.enabled === false ? { opacity: .55 } : undefined}>
                  <td>
                    <input type="checkbox" role="switch" aria-label={`Include ${s.name} in this draft`}
                           disabled={!canEdit} checked={s.enabled !== false}
                           onChange={(e) => patch(s.id, { enabled: e.target.checked })} />
                  </td>
                  <td className="name">{s.name}</td>
                  <td className="mono">{s.code}</td>
                  <td>
                    <span className="pill">{sections.length}</span>{" "}
                    <span className="muted" style={{ fontSize: 12 }}>{sections.map((x) => x.section || "—").join(" ")}</span>
                  </td>
                  <td>
                    <select className="input" style={{ width: 200 }} disabled={!canEdit}
                            value={s.managerUserId ?? ""}
                            onChange={(e) => patch(s.id, { managerUserId: e.target.value || null })}>
                      <option value="">Unassigned</option>
                      {snap.users.filter((u) => u.role !== "teacher")
                        .map((u) => <option key={u.id} value={u.id}>{u.name} — {u.role}</option>)}
                    </select>
                  </td>
                  <td>
                    <input className="input" type="number" min={1} max={8} style={{ width: 78 }} disabled={!canEdit}
                           value={s.periodsPerDay}
                           onChange={(e) => patch(s.id, { periodsPerDay: Number(e.target.value) })} />
                  </td>
                  <td>
                    <input className="input" type="number" min={1} max={7} style={{ width: 78 }} disabled={!canEdit}
                           value={s.daysPerWeek}
                           onChange={(e) => patch(s.id, { daysPerWeek: Number(e.target.value) })} />
                  </td>
                  <td>
                    <input className="input" disabled={!canEdit} value={s.note} placeholder="—"
                           onChange={(e) => patch(s.id, { note: e.target.value })} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
