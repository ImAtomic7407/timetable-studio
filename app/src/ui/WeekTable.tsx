import type { Day, GridConfig, Period } from "../domain/types";

export type WeekSlot = { line1: string; line2: string } | null;

/**
 * One week, days across and periods down — the shape every printed timetable in
 * the college already uses. Days, periods and their times come from the
 * timetable's own grid; callers say what sits in a slot and, where a class's
 * day is shorter, which slots exist at all.
 */
export function WeekTable({ grid, at, exists }: {
  grid: GridConfig;
  at: (day: Day, period: Period) => WeekSlot;
  exists?: (day: Day, period: number) => boolean;
}) {
  return (
    <div className="table-wrap" id="printable">
      <table className="data week">
        <thead>
          <tr><th>Period</th>{grid.days.map((d) => <th key={d}>{d}</th>)}</tr>
        </thead>
        <tbody>
          {grid.periods.map((p) => (
            <tr key={p.n} className={p.n === grid.lunchAfter ? "lunch-after" : undefined}>
              <td className="name period">P{p.n}<span>{p.start}–{p.end}</span></td>
              {grid.days.map((d) => {
                if (exists && !exists(d, p.n)) {
                  return <td key={d} className="void" title="Not part of this day" aria-label="No period here" />;
                }
                const hit = at(d, p.n as Period);
                return (
                  <td key={d} className={hit ? "" : "free"}>
                    {hit ? <>{hit.line1}<span className="sub">{hit.line2}</span></> : "·"}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The shape of the teaching week in one plain sentence, read off the grid. */
export function describeTeachingDays(grid: GridConfig): string {
  const byEnd = new Map<number, string[]>();
  for (const [year, end] of Object.entries(grid.lastPeriodByYear)) {
    byEnd.set(end, [...(byEnd.get(end) ?? []), year]);
  }
  const years = [...byEnd].sort((a, b) => a[0] - b[0]).map(([end, ys]) =>
    `${ys.length > 1 ? "years" : "year"} ${ys.join(" and ")} ${ys.length > 1 ? "end" : "ends"} after period ${end}`);
  const days = Object.entries(grid.lastPeriodByDay)
    .filter((e): e is [string, number] => typeof e[1] === "number")
    .map(([day, end]) => `${day} ends after period ${end} for everyone`);
  const first = grid.days[0];
  const last = grid.days[grid.days.length - 1];
  return [`${first} to ${last}, up to ${grid.periods.length} periods a day`, ...years, ...days].join("; ") + ".";
}
