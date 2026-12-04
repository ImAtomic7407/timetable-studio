import { useStore } from "../../store/store";
import { WeekTable, type WeekSlot } from "../../ui/WeekTable";
import { cellKey, slotExists, teacherCodeFor, type Day, type Period } from "../../domain/types";
import { printPage } from "../../native/files";

/**
 * A teacher's own week, taken from whatever is published. There is nothing to
 * pick and nothing to change — this is the page that answers "where am I now".
 */
export function MyWeekPage() {
  const { snap, maps, activeTimetable, effectiveUser } = useStore();
  if (!snap) return null;

  if (!activeTimetable) return (
    <div className="page scroll">
      <div className="empty"><b>Nothing published yet</b>
        Your week appears here the moment a timetable goes live.</div>
    </div>
  );

  // An account made offline names its teacher by id; one made on the server, by employee code.
  const code = effectiveUser?.teacherCode;
  const teacher = snap.teachers.find((t) =>
    t.id === effectiveUser?.teacherId || (!!code && teacherCodeFor(t.id) === code));

  // Linked, but added after this timetable was made: the timetable simply has no classes for them.
  const linked = !!effectiveUser?.teacherId || !!code;
  if (!teacher) return (
    <div className="page scroll">
      {linked
        ? <div className="empty"><b>No classes for you in this timetable yet</b>
            You were added after “{activeTimetable?.name ?? "this timetable"}” was made. Your week will appear here once the next timetable includes you.</div>
        : <div className="empty"><b>This account is not linked to a teacher</b>
            Ask the registrar to link it, and your week will appear here.</div>}
    </div>
  );

  const grid = activeTimetable.config.grid;
  /** The class this teacher has in a slot, if any. */
  const lessonAt = (day: Day, period: Period) => {
    for (const s of snap.sections) {
      if (!slotExists(grid, s.year, day, period)) continue;
      const c = activeTimetable.cells[cellKey(s.id, day, period)];
      if (c?.subjectId && c.teacherId === teacher.id) return { section: s, cell: c, subjectId: c.subjectId };
    }
    return null;
  };
  const at = (day: Day, period: Period): WeekSlot => {
    const hit = lessonAt(day, period);
    if (!hit) return null;
    return {
      line1: maps.subjects.get(hit.subjectId)?.name ?? "",
      line2: [hit.section.name, hit.cell.roomId ? maps.rooms.get(hit.cell.roomId)?.name : null].filter(Boolean).join(" · "),
    };
  };
  // A period no class has (Saturday's sixth) is not part of anyone's week.
  const exists = (day: Day, period: number) => snap.sections.some((s) => slotExists(grid, s.year, day, period));

  // Counted by id: section names themselves contain " · ", so the display line cannot be split back apart.
  let periods = 0;
  const sections = new Map<string, string>();
  const subjects = new Map<string, string>();
  for (const d of grid.days) for (const p of grid.periods) {
    const hit = lessonAt(d, p.n as Period);
    if (!hit) continue;
    periods += 1;
    sections.set(hit.section.id, hit.section.name);
    subjects.set(hit.subjectId, maps.subjects.get(hit.subjectId)?.name ?? hit.subjectId);
  }

  return (
    <div className="page scroll">
      <div className="page-head">
        <div>
          <h1>{teacher.name}</h1>
          <p className="lede">
            {periods} period{periods === 1 ? "" : "s"} a week, cap {teacher.maxPerWeek} ·{" "}
            {sections.size} class{sections.size === 1 ? "" : "es"} · {subjects.size} subject
            {subjects.size === 1 ? "" : "s"} · live in {activeTimetable.name}
          </p>
        </div>
        <button className="btn sm" onClick={() => void printPage()}>Print</button>
      </div>

      <WeekTable grid={grid} at={at} exists={exists} />

      <dl className="panel facts">
        <div><dt>Classes</dt><dd className="text">{[...sections.values()].join(", ") || "—"}</dd></div>
        <div><dt>Subjects</dt><dd className="text">{[...subjects.values()].join(", ") || "—"}</dd></div>
      </dl>
    </div>
  );
}
