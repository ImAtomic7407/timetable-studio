import { useCallback, useEffect, useState } from "react";
import { useLive } from "../../data/api/live";
import { controlsApi, forText, switchable, type CategoryLine } from "./notifyControls";
import "./notifications.css";

/** The switches, one table per category: kept apart from the page so it can be checked without a browser. */
export function SwitchTable({ categories, busy, onSwitch }: {
  categories: CategoryLine[];
  busy: string | null;
  onSwitch: (kind: string, on: boolean) => void;
}) {
  return (
    <div className="nf-cats">
      {categories.map((c) => (
        <section key={c.key} className="nf-cat" aria-labelledby={`nf-${c.key}`}>
          <h2 id={`nf-${c.key}`}>{c.label}</h2>
          <table className="data nf-table">
            <thead><tr><th>Notification</th><th>Goes to</th><th>Sent</th></tr></thead>
            <tbody>
              {c.kinds.map((k) => (
                <tr key={k.kind}>
                  <td>{k.label}</td>
                  <td className="nf-for">{forText(k.for)}</td>
                  <td>
                    <label className="nf-switch">
                      <input type="checkbox" role="switch" aria-label={k.label}
                        checked={switchable(c) ? k.on : true}
                        disabled={!switchable(c) || busy === k.kind}
                        onChange={(e) => onSwitch(k.kind, e.target.checked)} />
                      <span>{!switchable(c) ? "Always sent" : k.on ? "On" : "Off"}</span>
                    </label>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </div>
  );
}

/** Management › Notifications: which notifications the college sends at all. */
export function NotificationsPage() {
  const [cats, setCats] = useState<CategoryLine[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    try { setCats((await controlsApi.switches()).categories); setErr(""); }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not load the notifications."); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useLive(["notifications"], () => void load());

  const onSwitch = async (kind: string, on: boolean) => {
    setBusy(kind);
    setErr("");
    try { setCats((await controlsApi.setSwitch(kind, on)).categories); }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not change it."); }
    finally { setBusy(null); }
  };

  return (
    <div className="page scroll">
      <div className="page-head">
        <div>
          <h1>Notifications</h1>
          <p className="lede">Switch off what the college should not send.</p>
        </div>
      </div>
      {err && <p className="nf-err" role="alert">{err}</p>}
      {cats ? <SwitchTable categories={cats} busy={busy} onSwitch={(k, on) => void onSwitch(k, on)} /> : !err && <p className="nf-wait">Loading…</p>}
    </div>
  );
}
