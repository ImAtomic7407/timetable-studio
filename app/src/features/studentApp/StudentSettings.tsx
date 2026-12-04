import { useMemo, useState } from "react";
import { NotifySwitches, type SwitchSource } from "../notifications/NotifySwitches";
import { apiRequest } from "../../data/api/apiClient";
import { ChangesRow } from "../../native/ChangesRow";
import { passwordChanged } from "../../native/phoneVault";
import { useStore, type ThemePref } from "../../store/store";
import { passwordProblem } from "../admin/password";
import { Section } from "./parts";
import { StudentCard } from "./StudentCard";
import type { StudentApi, StudentHome } from "./studentApi";

const LOOKS: [ThemePref, string][] = [["light", "Light"], ["dark", "Dark"], ["auto", "Same as my phone"]];

function Password() {
  const [cur, setCur] = useState("");
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const bad = passwordProblem(cur, a, b);
    if (bad) { setMsg({ ok: false, text: bad }); return; }
    setBusy(true);
    try {
      await apiRequest<void>("/api/auth/me/password", { method: "POST", body: JSON.stringify({ current: cur, next: a }) });
      setCur(""); setA(""); setB("");
      void passwordChanged(a, cur).catch(() => {});
      setMsg({ ok: true, text: "Your password is changed." });
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not change the password" }); }
    finally { setBusy(false); }
  };
  return (
    <form className="s-card s-form" onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
      <label className="s-field"><span className="s-lbl">Password now</span>
        <input type="password" autoComplete="current-password" value={cur} disabled={busy} onChange={(e) => setCur(e.target.value)} /></label>
      <label className="s-field"><span className="s-lbl">New password</span>
        <input type="password" autoComplete="new-password" value={a} disabled={busy} onChange={(e) => setA(e.target.value)} /></label>
      <label className="s-field"><span className="s-lbl">New password again</span>
        <input type="password" autoComplete="new-password" value={b} disabled={busy} onChange={(e) => setB(e.target.value)} /></label>
      <div className="s-req-foot">
        <span />
        <button type="submit" className="s-btn quiet sm" disabled={busy}>{busy ? "Saving…" : "Change password"}</button>
      </div>
      {msg && <p className={msg.ok ? "s-meta" : "s-error"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
    </form>
  );
}

/**
 * Settings: password, look, my card, my details, sign out. While staff are
 * viewing as the student, password, look and sign-out are not shown at all:
 * they would change the student's account or the staff member's own look.
 */
export function StudentSettings({ home, api, viewing }: { home: StudentHome; api: StudentApi; viewing: boolean }) {
  const { signOut, themePref, setThemePref } = useStore();
  const { me } = home;
  const switches = useMemo<SwitchSource>(() => ({ mine: api.notifyKinds, setMute: api.mute }), [api]);
  return (
    <div className="s-page s-settings">
      <header className="s-hello"><h1>Settings</h1></header>
      <div className="s-cols">
        <div className="s-col">
          <Section title="My card">
            <StudentCard home={home} api={api} viewing={viewing} />
          </Section>
          <Section title="My details">
            <dl className="s-card s-facts">
              <div><dt>Name</dt><dd>{me.name}</dd></div>
              <div><dt>Roll no.</dt><dd>{me.rollNo}</dd></div>
              <div><dt>Class</dt><dd>{me.className}</dd></div>
              {me.fields.map((x) => <div key={x.label}><dt>{x.label}</dt><dd>{x.value}</dd></div>)}
            </dl>
            <p className="s-meta">Something wrong here? The office can correct it.</p>
          </Section>
          <Section title="Notifications">
            <div className="s-card"><NotifySwitches source={switches} locked={viewing} /></div>
          </Section>
        </div>
        {!viewing && (
          <div className="s-col">
            <Section title="Look">
              <div className="s-switch" role="group" aria-label="Look">
                {LOOKS.map(([k, label]) => (
                  <button key={k} type="button" aria-pressed={themePref === k} onClick={() => void setThemePref(k)}>{label}</button>
                ))}
              </div>
            </Section>
            <Section title="Password"><Password /></Section>
            <Section title="Sign out">
              <ChangesRow look={{ line: "s-meta", button: "s-btn quiet" }} />
              <button type="button" className="s-btn quiet" onClick={() => signOut()}>Sign out</button>
            </Section>
          </div>
        )}
      </div>
    </div>
  );
}
