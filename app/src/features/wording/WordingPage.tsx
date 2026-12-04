import { useEffect, useState } from "react";
import { WordingList, type AppFilter } from "./WordingList";
import { reloadWords, savedWords, watchSavedWords } from "./Wording";
import { removeChange } from "./api";
import { buildIndex, APP_NAMES, type Change, type UiApp } from "./match";
import { WordBox, type Target } from "./WordBox";

/** Management › Words: every line that was reworded or hidden, with Put back. */
export function WordingPage() {
  const [changes, setChanges] = useState<readonly Change[]>(savedWords());
  const [filter, setFilter] = useState<AppFilter>("all");
  const [box, setBox] = useState<Target | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => watchSavedWords(() => setChanges(savedWords())), []);
  useEffect(() => { void reloadWords(); }, []);

  const putBack = async (c: Change) => {
    setErr("");
    try { await removeChange(c.id); await reloadWords(); } catch (e) { setErr(e instanceof Error ? e.message : "Could not put back."); }
  };

  return (
    <div className="page scroll">
      <div className="page-head">
        <div>
          <h1>Words</h1>
          <p className="lede">Lines you rewrote or hid on any screen.</p>
        </div>
        <div className="page-head-tools">
          <select className="input" aria-label="Show" value={filter} onChange={(e) => setFilter(e.target.value as AppFilter)}>
            <option value="all">Everywhere</option>
            {(Object.keys(APP_NAMES) as UiApp[]).map((a) => <option key={a} value={a}>{APP_NAMES[a]}</option>)}
          </select>
        </div>
      </div>
      {err && <p className="wd-err" role="alert">{err}</p>}
      <WordingList changes={changes} filter={filter} onPutBack={(c) => void putBack(c)}
        onChange={(c) => setBox({ app: c.app, place: c.place === "*" ? "*" : c.place, original: c.original })} />
      {box && <WordBox key={`${box.app}|${box.place}|${box.original}`} target={box} index={buildIndex(changes as Change[])}
        onClose={() => setBox(null)} onChanged={reloadWords} />}
    </div>
  );
}
