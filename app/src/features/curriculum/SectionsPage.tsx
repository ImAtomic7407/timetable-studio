import { useStore } from "../../store/store";
import { PageName } from "../../shell/PageName";

export function SectionsPage() {
  const { snap, activeTimetable, setRoute, setViewMode, setFocusSectionId } = useStore();
  if (!snap) return null;

  const filled = (sectionId: string) =>
    Object.entries(activeTimetable?.cells ?? {})
      .filter(([k, c]) => k.startsWith(`${sectionId}|`) && c.subjectId).length;

  const subjectsOf = (sectionId: string) =>
    new Set(snap.batchSubjects.filter((b) => b.sectionId === sectionId).map((b) => b.subjectId)).size;

  return (
    <div className="page scroll">
      <PageName route="sections" />
      <p className="lede">Every batch that gets its own row on the wall. Open one to edit just that week.</p>

      {snap.streams.map((stream) => {
        const rows = snap.sections.filter((s) => s.program === stream.name);
        if (rows.length === 0) return null;
        return (
          <div key={stream.id}>
            <div className="section-head"><h2>{stream.name}</h2></div>
            <div className="table-wrap">
              <table className="data">
                <thead><tr><th>Section</th><th>Year</th><th>Subjects</th><th>Filled slots</th><th /></tr></thead>
                <tbody>
                  {rows.map((s) => (
                    <tr key={s.id}>
                      <td className="name">{s.name}</td>
                      <td className="mono">{s.year}</td>
                      <td className="mono">{subjectsOf(s.id)}</td>
                      <td className="mono">{filled(s.id)} / 30</td>
                      <td className="actions">
                        <button className="btn sm" onClick={() => {
                          setFocusSectionId(s.id); setViewMode("section"); setRoute("editor");
                        }}>Open week</button>{" "}
                        <button className="btn sm ghost" onClick={() => { setFocusSectionId(s.id); setRoute("batch"); }}>
                          Adjust subjects
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </div>
  );
}
