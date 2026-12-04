import { useStore } from "../../store/store";
import { parseCellKey } from "../../domain/types";
import { PageName } from "../../shell/PageName";

export function ConflictsPage() {
  const { violations, maps, setRoute, setSelection, setViewMode, setFocusSectionId } = useStore();

  const groups = new Map<string, typeof violations>();
  for (const v of violations) groups.set(v.ruleName, [...(groups.get(v.ruleName) ?? []), v]);

  const jump = (cellKey: string) => {
    const { sectionId } = parseCellKey(cellKey);
    setFocusSectionId(sectionId);
    setSelection([cellKey]);
    setViewMode("wall");
    setRoute("editor");
  };

  return (
    <div className="page scroll">
      <PageName route="conflicts" />
      <p className="lede">Hard conflicts block publishing; soft ones do not.</p>

      {violations.length === 0 ? (
        <div className="panel empty"><b>Nothing to answer for</b>Every rule carrying weight is satisfied.</div>
      ) : (
        [...groups.entries()].sort(([, a], [, b]) => Number(!!b[0].special) - Number(!!a[0].special)).map(([rule, list]) => (
          <div key={rule}>
            <div className="section-head">
              <h2>{rule}</h2>
              <div className="rest">
                {list[0].special && <span className="rule-special on">Special rule</span>}
                <span className={`pill ${list[0].severity === "hard" ? "" : "gold"}`}>
                  {list.length} · {list[0].severity}
                </span>
              </div>
            </div>
            <div className="table-wrap">
              <table className="data">
                <thead><tr><th>What is wrong</th><th>Where</th><th /></tr></thead>
                <tbody>
                  {list.slice(0, 60).map((v, i) => {
                    // Whole-timetable findings — fairness of load, fairness of free
                    // periods — belong to no single slot, so there is nowhere to jump to.
                    const loc = v.cellKeys[0] ? parseCellKey(v.cellKeys[0]) : null;
                    return (
                      <tr key={i}>
                        <td className="name" style={{ fontWeight: 400, color: "var(--ink)" }}>{v.message}</td>
                        <td className="mono muted">
                          {loc
                            ? `${maps.sections.get(loc.sectionId)?.name ?? loc.sectionId} · ${loc.day} P${loc.period}`
                            : "Whole timetable"}
                        </td>
                        <td className="actions">
                          {loc && (
                            <button className="btn sm" onClick={() => jump(v.cellKeys[0])}>Go to slot</button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ))
      )}
    </div>
  );
}
