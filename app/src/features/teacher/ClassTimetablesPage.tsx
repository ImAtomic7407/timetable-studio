import { useEffect, useState } from "react";
import { useStore } from "../../store/store";
import { WeekTable, type WeekSlot } from "../../ui/WeekTable";
import { cellKey, slotExists, type Day, type Period } from "../../domain/types";
import { printPage } from "../../native/files";

/** Every class's published week, one at a time. Read-only for everybody. */
export function ClassTimetablesPage() {
  const { snap, maps, activeTimetable, focus } = useStore();
  // Opened from search or a link on another page: that class first.
  const [sectionId, setSectionId] = useState(focus?.section ?? "");
  useEffect(() => { if (focus?.section) setSectionId(focus.section); }, [focus?.section]);
  if (!snap) return null;

  if (!activeTimetable) return (
    <div className="page scroll">
      <div className="empty"><b>Nothing published yet</b>
        Class timetables appear here once a timetable goes live.</div>
    </div>
  );

  const groupOf = (s: { program: string; year: number }) => `${s.program} · year ${s.year}`;
  const groups = [...new Set(snap.sections.map(groupOf))];
  const current = sectionId || snap.sections[0]?.id || "";
  const section = maps.sections.get(current);
  const grid = activeTimetable.config.grid;

  const at = (day: Day, period: Period): WeekSlot => {
    const c = activeTimetable.cells[cellKey(current, day, period)];
    if (!c?.subjectId) return null;
    return {
      line1: maps.subjects.get(c.subjectId)?.name ?? "",
      line2: [
        c.teacherId ? maps.teachers.get(c.teacherId)?.name : null,
        c.roomId ? maps.rooms.get(c.roomId)?.name : null,
      ].filter(Boolean).join(" · "),
    };
  };

  return (
    <div className="page scroll">
      <div className="page-head">
        <div>
          <h1>Class timetables</h1>
          <p className="lede">The live week for any class, from {activeTimetable.name}.</p>
        </div>
        <div className="page-head-tools">
          <select className="input" value={current} onChange={(e) => setSectionId(e.target.value)}
                  aria-label="Class">
            {groups.map((g) => (
              <optgroup key={g} label={g}>
                {snap.sections.filter((s) => groupOf(s) === g)
                  .map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </optgroup>
            ))}
          </select>
          <button className="btn sm" onClick={() => void printPage()}>Print</button>
        </div>
      </div>

      <WeekTable grid={grid} at={at}
                 exists={(day, period) => !!section && slotExists(grid, section.year, day, period)} />
    </div>
  );
}
