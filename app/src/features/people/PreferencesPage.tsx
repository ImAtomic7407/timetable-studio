import { useState } from "react";
import { useStore } from "../../store/store";
import { loadCsSchoolConfig, slotExists, type Day, type Period } from "../../domain/types";
import { PageName } from "../../shell/PageName";

export function PreferencesPage() {
  const { snap, saveEntity, permitted, activeTimetable } = useStore();
  const [id, setId] = useState<string>("");
  if (!snap) return null;

  const teacher = snap.teachers.find((t) => t.id === (id || snap.teachers[0]?.id));
  if (!teacher) return null;
  const canEdit = permitted("people.manage");
  const grid = activeTimetable?.config.grid ?? loadCsSchoolConfig().grid;
  // A period no class has is nobody's to be unavailable for.
  const exists = (day: Day, period: number) => snap.sections.some((s) => slotExists(grid, s.year, day, period));

  const isOff = (day: Day, period: Period) =>
    teacher.unavailable.some((u) => u.day === day && u.period === period);

  const toggle = (day: Day, period: Period) => {
    const unavailable = isOff(day, period)
      ? teacher.unavailable.filter((u) => !(u.day === day && u.period === period))
      : [...teacher.unavailable, { day, period }];
    saveEntity("teachers", snap.teachers.map((t) => (t.id === teacher.id ? { ...t, unavailable } : t)),
      "people.availability", `Availability changed for ${teacher.name}`);
  };

  const patch = (p: Partial<typeof teacher>) =>
    saveEntity("teachers", snap.teachers.map((t) => (t.id === teacher.id ? { ...t, ...p } : t)),
      "people.preferences", `Preferences changed for ${teacher.name}`);

  return (
    <div className="page scroll">
      <PageName route="preferences" />
      <p className="lede">
        Mark the slots a teacher cannot take. The rule <em>Teacher availability respected</em> turns anything
        scheduled into those slots into a conflict in the editor.
      </p>

      <label className="field" style={{ maxWidth: 340 }}>
        <span>Teacher</span>
        <select value={teacher.id} onChange={(e) => setId(e.target.value)}>
          {snap.teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </label>

      <div className="section-head"><h2>Unavailable slots</h2></div>
      <div className="panel panel-pad" style={{ overflowX: "auto" }}>
        <table className="data" style={{ width: "auto" }}>
          <thead>
            <tr><th /> {grid.days.map((d) => <th key={d} style={{ textAlign: "center" }}>{d.slice(0, 3)}</th>)}</tr>
          </thead>
          <tbody>
            {grid.periods.map(({ n }) => {
              const p = n as Period;
              return (
              <tr key={p}>
                <td className="name">Period {p}</td>
                {grid.days.map((d) => (!exists(d, p) ? (
                  <td key={d} className="void" title="No class has this period" />
                ) : (
                  <td key={d} style={{ textAlign: "center" }}>
                    <button
                      className="chip"
                      disabled={!canEdit}
                      aria-pressed={isOff(d, p)}
                      onClick={() => toggle(d, p)}
                      style={{ minWidth: 76 }}
                    >
                      {isOff(d, p) ? "Unavailable" : "Free"}
                    </button>
                  </td>
                )))}
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="section-head"><h2>Scheduling preferences</h2></div>
      <div className="panel panel-pad" style={{ maxWidth: 520 }}>
        <label className="check">
          <input type="checkbox" checked={teacher.prefersEarly} disabled={!canEdit}
                 onChange={(e) => patch({ prefersEarly: e.target.checked })} />
          Prefers early periods
        </label>
        <div className="row" style={{ marginTop: 10 }}>
          <label className="field"><span>Max per day</span>
            <input type="number" min={1} max={5} value={teacher.maxPerDay} disabled={!canEdit}
                   onChange={(e) => patch({ maxPerDay: Number(e.target.value) })} /></label>
          <label className="field"><span>Max per week</span>
            <input type="number" min={1} max={30} value={teacher.maxPerWeek} disabled={!canEdit}
                   onChange={(e) => patch({ maxPerWeek: Number(e.target.value) })} /></label>
        </div>
        <label className="field"><span>Note</span>
          <textarea value={teacher.note} disabled={!canEdit}
                    onChange={(e) => patch({ note: e.target.value })} /></label>
      </div>
    </div>
  );
}
