import { useState } from "react";
import { useStore } from "../../store/store";
import { cellKey, slotExists, type Day, type Period } from "../../domain/types";
import { printPage } from "../../native/files";

export function ReportsPage() {
  const { snap, maps, activeTimetable } = useStore();
  const [kind, setKind] = useState<"section" | "teacher">("section");
  const [id, setId] = useState("");
  if (!snap || !activeTimetable) return null;

  const targetId = id || (kind === "section" ? snap.sections[0]?.id : snap.teachers[0]?.id);
  const grid = activeTimetable.config.grid;
  const section = kind === "section" ? maps.sections.get(targetId) : undefined;
  // A section's page shows its own day; a teacher's shows every period some class has.
  const exists = (day: Day, period: number) => (section
    ? slotExists(grid, section.year, day, period)
    : snap.sections.some((s) => slotExists(grid, s.year, day, period)));
  const title = kind === "section"
    ? maps.sections.get(targetId)?.name ?? ""
    : maps.teachers.get(targetId)?.name ?? "";

  const at = (day: Day, period: number) => {
    if (kind === "section") {
      const c = activeTimetable.cells[cellKey(targetId, day, period as Period)];
      if (!c?.subjectId) return null;
      return {
        line1: maps.subjects.get(c.subjectId)?.name ?? "",
        line2: [c.teacherId ? maps.teachers.get(c.teacherId)?.name : null, c.roomId ? maps.rooms.get(c.roomId)?.name : null]
          .filter(Boolean).join(" · "),
      };
    }
    for (const s of snap.sections) {
      if (!slotExists(grid, s.year, day, period)) continue;
      const c = activeTimetable.cells[cellKey(s.id, day, period as Period)];
      if (c?.subjectId && c.teacherId === targetId)
        return {
          line1: maps.subjects.get(c.subjectId)?.name ?? "",
          line2: [s.name, c.roomId ? maps.rooms.get(c.roomId)?.name : null].filter(Boolean).join(" · "),
        };
    }
    return null;
  };

  return (
    <div className="page scroll">
      <h1>Reports &amp; print</h1>
      <p className="lede">One page per section or per teacher, taken from <strong>{activeTimetable.name}</strong>.</p>

      <div className="row" style={{ maxWidth: 640, alignItems: "flex-end" }}>
        <label className="field"><span>View</span>
          <select value={kind} onChange={(e) => { setKind(e.target.value as "section" | "teacher"); setId(""); }}>
            <option value="section">By section</option><option value="teacher">By teacher</option>
          </select></label>
        <label className="field"><span>{kind === "section" ? "Section" : "Teacher"}</span>
          <select value={targetId} onChange={(e) => setId(e.target.value)}>
            {(kind === "section" ? snap.sections : snap.teachers).map((x) => (
              <option key={x.id} value={x.id}>{x.name}</option>
            ))}
          </select></label>
        <div className="field"><span>&nbsp;</span>
          <button className="btn primary" onClick={() => void printPage()}>Print</button></div>
      </div>

      <div className="section-head"><h2>{title}</h2></div>
      <div className="table-wrap" id="printable">
        <table className="data">
          <thead>
            <tr><th>Period</th>{grid.days.map((d) => <th key={d}>{d}</th>)}</tr>
          </thead>
          <tbody>
            {grid.periods.map((p) => (
              <tr key={p.n}>
                <td className="name" style={{ whiteSpace: "nowrap" }}>
                  P{p.n}<div className="muted mono" style={{ fontSize: 11 }}>{p.start}–{p.end}</div>
                </td>
                {grid.days.map((d) => {
                  if (!exists(d, p.n)) return <td key={d} className="void" title="Not part of this day" />;
                  const hit = at(d, p.n);
                  return (
                    <td key={d}>
                      {hit ? (
                        <>
                          <div style={{ color: "var(--ink)" }}>{hit.line1}</div>
                          <div className="muted" style={{ fontSize: 12 }}>{hit.line2}</div>
                        </>
                      ) : <span className="muted">—</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
