import { useMemo } from "react";
import { useStore } from "../../store/store";
import { evaluate } from "../../domain/rules";
import { STAGE } from "../../domain/types";

const when = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/**
 * The registrar's first screen. Every figure here is measured against the
 * timetable that is actually live — not whichever draft happens to be open —
 * because that is the only one anybody is following.
 */
export function OverviewPage() {
  const { snap, violations, permitted } = useStore();

  const live = snap?.timetables.find((t) => t.status === "published") ?? null;

  const liveViolations = useMemo(() => {
    if (!snap || !live) return [];
    return evaluate({
      cells: live.cells,
      sections: snap.sections,
      subjects: Object.fromEntries(snap.subjects.map((s) => [s.id, s])),
      teachers: Object.fromEntries(snap.teachers.map((t) => [t.id, t])),
      batchSubjects: snap.batchSubjects,
      sharedRoomIds: new Set(snap.rooms.filter((r) => r.shared).map((r) => r.id)),
      labRoomIds: new Set(snap.rooms.filter((r) => r.kind === "lab").map((r) => r.id)),
      rules: Object.fromEntries(snap.rules.map((r) => [r.id, r])),
    });
  }, [snap, live]);

  if (!snap) return null;

  const shown = live ? liveViolations : violations;
  const hard = shown.filter((v) => v.severity === "hard").length;
  const soft = shown.length - hard;

  const slots = live ? Object.values(live.cells) : [];
  const filled = slots.filter((c) => c.subjectId).length;
  const fill = slots.length ? Math.round((filled / slots.length) * 100) : 0;

  const facts = [
    ["Classes", snap.sections.length],
    ["Programmes", snap.streams.length],
    ["Teachers", snap.teachers.length],
    ["Subjects", snap.subjects.length],
    ["Rooms", snap.rooms.length],
    ["Saved versions", snap.timetables.length],
  ] as const;

  return (
    <div className="page scroll">
      <h1>Overview</h1>
      <p className="lede">What the college is running on today, and how it holds together.</p>

      <div className="panel live">
        <div className="live-main">
          <span className={`status ${live ? "published" : "draft"}`}>
            {live ? STAGE.published.label : "Nothing live"}
          </span>
          <h2>{live?.name ?? "No timetable published"}</h2>
          <p>
            {live
              ? <>Published {when(live.updatedAt)} by {live.createdBy}. Students and staff are following this one.</>
              : <>Until a timetable is published, nothing here is in force.</>}
          </p>
        </div>
        <dl className="live-figs">
          <div>
            <dt>Clashes</dt>
            <dd className={hard ? "bad" : "ok"}>{hard}</dd>
          </div>
          <div>
            <dt>Soft warnings</dt>
            <dd className={soft ? "warn" : ""}>{soft}</dd>
          </div>
          <div>
            <dt>Slots filled</dt>
            <dd>{fill}<small>%</small></dd>
          </div>
        </dl>
      </div>

      <dl className="panel facts">
        {facts.map(([k, v]) => (
          <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
        ))}
      </dl>

      <div className="section-head"><h2>Saved versions</h2></div>
      <div className="table-wrap">
        <table className="data">
          <thead><tr><th>Name</th><th>Stage</th><th>Built by</th><th>Last changed</th></tr></thead>
          <tbody>
            {snap.timetables.map((t) => (
              <tr key={t.id}>
                <td className="name">{t.name}{t.note && <div className="sub">{t.note}</div>}</td>
                <td><span className={`status ${t.status}`}>{STAGE[t.status].label}</span></td>
                <td>{t.createdBy}</td>
                <td className="mono">{when(t.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {!permitted("timetable.manage") && (
        <p className="page-note">
          Every page here is yours to read. Building and publishing is done from the developer account.
        </p>
      )}
    </div>
  );
}
