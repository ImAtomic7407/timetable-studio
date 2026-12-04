import { APP_NAMES, describeChange, type Change, type UiApp } from "./match";
import { ROUTE_TITLES } from "../../shell/nav";

export type AppFilter = "all" | UiApp;

const placeName = (c: Change): string => {
  if (c.place === "*") return "Every page";
  if (c.app === "office") return (ROUTE_TITLES as Record<string, { title: string } | undefined>)[c.place]?.title ?? c.place;
  return c.place === "login" ? "Sign in" : c.place;
};

/** Every saved change: where, the words as built, the words now, and Put back. */
export function WordingList({ changes, filter, onPutBack, onChange }: {
  changes: readonly Change[]; filter: AppFilter; onPutBack: (c: Change) => void; onChange: (c: Change) => void;
}) {
  const rows = changes
    .filter((c) => filter === "all" || c.app === filter)
    .sort((a, b) => a.app.localeCompare(b.app) || a.place.localeCompare(b.place) || a.original.localeCompare(b.original));
  if (rows.length === 0) return <p className="muted">No words changed yet.</p>;
  return (
    <div className="x-scroll" data-ui-skip>
      <table className="data wd-table">
        <thead><tr><th>Where</th><th>Built as</th><th>Now</th><th aria-label="Actions" /></tr></thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.id}>
              <td><b>{APP_NAMES[c.app]}</b><br /><span className="muted">{placeName(c)}</span></td>
              <td>{c.original}</td>
              <td className={c.hidden ? "muted" : undefined}>{describeChange(c)}</td>
              <td className="wd-actions">
                <button type="button" className="btn sm" onClick={() => onChange(c)}>Change</button>
                <button type="button" className="btn sm" onClick={() => onPutBack(c)}>Put back</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
