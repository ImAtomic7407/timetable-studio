import { useEffect, useState } from "react";
import { controlsApi, offByCollege, switchable, type CategoryLine, type Mine } from "./notifyControls";
import "./notifications.css";

/** One switch per category the person can get; kept apart from the loader so it can be checked without a browser. */
export function CategorySwitches({ categories, muted, busy, locked, onMute }: {
  categories: CategoryLine[];
  muted: string[];
  busy: string | null;
  /** Viewing as someone: their switches show, none can be changed. */
  locked: boolean;
  onMute: (category: string, muted: boolean) => void;
}) {
  return (
    <ul className="nf-mine">
      {categories.map((c) => {
        const off = offByCollege(c);
        const allOff = off.length === c.kinds.length;
        const note = !switchable(c) ? "Always sent"
          : allOff ? "Switched off by the college"
          : off.length ? `The college has switched off: ${off.join(", ")}` : "";
        return (
          <li key={c.key} className="nf-mine-row">
            <div className="nf-mine-text">
              <span className="nf-mine-label">{c.label}</span>
              {note && <span className="nf-note">{note}</span>}
            </div>
            {switchable(c) && !allOff && (
              <input type="checkbox" role="switch" aria-label={c.label} checked={!muted.includes(c.key)}
                disabled={locked || busy === c.key}
                onChange={(e) => onMute(c.key, !e.target.checked)} />
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Where a person's switches are read and changed. */
export type SwitchSource = { mine: () => Promise<Mine>; setMute: (category: string, muted: boolean) => Promise<Mine> };

/** Staff (office and teachers) on their own sign-in. */
export const staffSwitches: SwitchSource = {
  mine: () => controlsApi.mine("staff"),
  setMute: (c, m) => controlsApi.setMute("staff", c, m),
};

/** Settings › Notifications, for the office, teacher and student apps alike. */
export function NotifySwitches({ source, locked = false }: { source: SwitchSource; locked?: boolean }) {
  const [mine, setMine] = useState<Mine | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    let live = true;
    source.mine().then((m) => { if (live) setMine(m); }, () => { if (live) setErr("Could not load your notification choices."); });
    return () => { live = false; };
  }, [source]);

  const onMute = async (category: string, muted: boolean) => {
    setBusy(category);
    setErr("");
    try { setMine(await source.setMute(category, muted)); }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not change it."); }
    finally { setBusy(null); }
  };

  if (err && !mine) return <p className="nf-err" role="alert">{err}</p>;
  if (!mine) return null;
  return (
    <div className="nf-settings">
      {err && <p className="nf-err" role="alert">{err}</p>}
      <CategorySwitches categories={mine.categories} muted={mine.muted} busy={busy} locked={locked} onMute={(c, m) => void onMute(c, m)} />
    </div>
  );
}
