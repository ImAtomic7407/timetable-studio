/** Shown when someone else changed what the page lists: the table is left where it is until the reader asks. */
export function StaleLine({ what, onReload }: { what: string; onReload: () => void }) {
  return (
    <p className="stale-line" role="status">
      {what} changed while you were looking.
      <button className="btn sm" onClick={onReload}>Show the latest</button>
    </p>
  );
}
