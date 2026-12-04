import { useEffect, useState } from "react";
import { useStore, type ThemePref } from "../../store/store";
import { hashPassword } from "../../domain/auth";
import { getAuthPort, isBackendDomain } from "../../data/domains/registry";
import type { QrStatus } from "../../data/domains/auth/authPort";
import { QrCode } from "../../ui/QrCode";
import { FaceRegister } from "../face/FaceRegister";
import { onThisComputer } from "../face/computer";
import { useTeacher } from "./TeacherApp";
import { MIN_PASSWORD, serverSession, teacherApi } from "./teacherApi";
import { readFeel, saveFeel, tick, unlockAudio, type Feel } from "./tick";
import { ChangesRow } from "../../native/ChangesRow";
import { passwordChanged } from "../../native/phoneVault";
import { ping, setSoundsOn, soundsOn } from "../../ui/sound";
import { printPage } from "../../native/files";
import { NotifySwitches, staffSwitches } from "../notifications/NotifySwitches";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const longDay = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const THEMES: [ThemePref, string, string, string][] = [
  ["light", "Light", "Best in bright rooms and daylight.", "l"],
  ["dark", "Dark", "Easier on the eyes in the evening.", "d"],
  ["auto", "Match device", "Follows your phone or computer.", "a"],
];

/** How the teacher side looks and sounds, and the account behind it. */
export function TeacherSettings() {
  const { effectiveUser, themePref, setThemePref, signOut, activeTimetable, impersonating } = useStore();
  const [feel, setFeel] = useState<Feel>(readFeel);
  const [sounds, setSounds] = useState(soundsOn);
  if (!effectiveUser) return null;
  // The nav link follows the section: computers only, and not while viewing as someone else.
  const faceShown = !impersonating && isBackendDomain("auth") && onThisComputer();
  const setF = (next: Feel) => { setFeel(next); saveFeel(next); };
  const grid = activeTimetable?.config.grid;
  const lunchP = grid?.periods.find((p) => p.n === grid.lunchAfter), afterLunch = grid?.periods.find((p) => p.n === (grid?.lunchAfter ?? 0) + 1);

  return (
    <div className="tpage"><div className="tpage-in">
      <h1 className="pt">Settings</h1>
      <div className="set">
        <nav className="setnav" aria-label="Settings sections">
          <a href="#s-look">Appearance</a><a href="#s-feel">Scroll feel</a><a href="#s-sound">Sounds</a>{isBackendDomain("auth") && <a href="#s-notify">Notifications</a>}<a href="#s-acct">Your account</a>
          <a href="#s-card">Sign-in card</a>{faceShown && <a href="#s-face">Face sign-in</a>}<a href="#s-day">The teaching day</a>
        </nav>
        <div className="sets">
          <section id="s-look"><h2>Appearance</h2>
            <div className="themes">
              {THEMES.map(([k, label, d, c]) => (
                <button key={k} className="theme" aria-pressed={themePref === k} onClick={() => setThemePref(k)}>
                  <div className={`pv ${c}`}><i /><i /></div><b>{label}</b><small>{d}</small>
                </button>
              ))}
            </div>
            
          </section>

          <section id="s-feel"><h2>Scroll feel</h2>
            <div className="tpanel rows">
              <label><span className="tx"><b>Tick sound</b></span>
                <input className="sw" type="checkbox" checked={feel.tick} onChange={(e) => setF({ ...feel, tick: e.target.checked })} aria-label="Tick sound" /></label>
              <label><span className="tx"><b>Vibration</b></span>
                <input className="sw" type="checkbox" checked={feel.buzz} onChange={(e) => setF({ ...feel, buzz: e.target.checked })} aria-label="Vibration" /></label>
              <div><span className="tx"><b>Try it</b><small>Plays three ticks.</small></span>
                <button className="tb sm" onClick={() => { unlockAudio(); [0, 90, 180].forEach((t, k) => setTimeout(() => tick(k === 2), t)); }}>Play</button></div>
            </div>
          </section>

          <section id="s-sound"><h2>Sounds</h2>
            <div className="tpanel rows">
              <label><span className="tx"><b>Click and ping</b><small>Kept on this device.</small></span>
                <input className="sw" type="checkbox" checked={sounds} aria-label="Click and ping"
                       onChange={(e) => { setSoundsOn(e.target.checked); setSounds(e.target.checked); }} /></label>
              <div><span className="tx"><b>Try it</b><small>Plays the notice ping.</small></span>
                <button className="tb sm" disabled={!sounds} onClick={() => setTimeout(ping, 60)}>Play</button></div>
            </div>
          </section>

          {isBackendDomain("auth") && (
            <section id="s-notify"><h2>Notifications</h2>
              <div className="tpanel"><NotifySwitches source={staffSwitches} locked={!!impersonating} /></div>
            </section>
          )}

          <section id="s-acct"><h2>Your account</h2>
            <div className="tpanel">
              <dl className="tkv">
                <dt>Signed in as</dt><dd>{effectiveUser.name}</dd>
                <dt>Username</dt><dd>{effectiveUser.username}</dd>
                <dt>Role</dt><dd>Teacher · School of Computer Science</dd>
              </dl>
              {impersonating
                ? <div className="rows" style={{ borderTop: "1px solid var(--line)" }}><div><span className="tx"><b>Password</b><small>Only {impersonating.name} can change their password.</small></span></div></div>
                : <Password />}
            </div>
            {!impersonating && <ChangesRow look={{ line: "sd", button: "tb sm" }} />}
          </section>

          <section id="s-card"><h2>Sign-in card</h2>
            <SignInCard disabled={!!impersonating} />
          </section>

          {!impersonating && isBackendDomain("auth") && <FaceRegister skin="teacher" />}

          {grid && (
            <section id="s-day"><h2>The teaching day</h2><p className="sd">Set by the office for the whole school.</p>
              <div className="tpanel"><ul className="periods">
                {grid.periods.map((p) => [
                  <li key={p.n}><span>Period {p.n}</span><span>{p.start} – {p.end}</span></li>,
                  p.n === grid.lunchAfter && lunchP && afterLunch && <li key="lunch" className="lunch"><span>Lunch</span><span>{lunchP.end} – {afterLunch.start}</span></li>,
                ])}
              </ul></div>
            </section>
          )}

          <div className="tpanel signout">
            <span>Signed in on this device.</span>
            <button className="tb danger sm" onClick={signOut}>Sign out</button>
          </div>
        </div>
      </div>
    </div></div>
  );
}

function Password() {
  const { effectiveUser, changePassword } = useStore();
  const { say } = useTeacher();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ a: "", b: "", c: "" });
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const bad = !f.a ? "Enter your current password."
      : f.b.length < MIN_PASSWORD ? `The new password needs at least ${MIN_PASSWORD} characters.`
      : f.b !== f.c ? "The two new passwords don’t match." : null;
    setMsg(bad); if (bad || busy) return;
    setBusy(true);
    try {
      if (serverSession()) { await teacherApi.changePassword(f.a, f.b); void passwordChanged(f.b, f.a).catch(() => {}); }
      else {
        if (effectiveUser && (await hashPassword(f.a)) !== effectiveUser.passwordHash) { setMsg("That is not your current password."); return; }
        await changePassword(f.b);
      }
      setOpen(false); setF({ a: "", b: "", c: "" });
      say({ title: "Password changed", body: serverSession() ? "Other devices will ask you to sign in again." : undefined });
    } catch (x) { setMsg(errText(x)); }
    finally { setBusy(false); }
  };

  if (!open) return (
    <div className="rows" style={{ borderTop: "1px solid var(--line)" }}>
      <div><span className="tx"><b>Password</b><small>At least {MIN_PASSWORD} characters.</small></span>
        <button className="tb sm" onClick={() => { setOpen(true); setMsg(null); }}>Change</button></div>
    </div>
  );
  return (
    <form className="pwform" onSubmit={submit}>
      <label>Current password<input type="password" autoFocus autoComplete="current-password" value={f.a} onChange={(e) => setF({ ...f, a: e.target.value })} /></label>
      <label>New password<input type="password" autoComplete="new-password" value={f.b} onChange={(e) => setF({ ...f, b: e.target.value })} /></label>
      <label>New password again<input type="password" autoComplete="new-password" value={f.c} onChange={(e) => setF({ ...f, c: e.target.value })} /></label>
      <p className={`pwmsg${msg ? " bad" : ""}`} role={msg ? "alert" : undefined}>{msg ?? `At least ${MIN_PASSWORD} characters.`}</p>
      <div style={{ display: "flex", gap: 8 }}>
        <button className="tb primary sm" disabled={busy}>{busy ? "Changing…" : "Change password"}</button>
        <button type="button" className="tb sm" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}

function SignInCard({ disabled }: { disabled: boolean }) {
  const { say } = useTeacher();
  const server = isBackendDomain("auth") && serverSession();
  const [status, setStatus] = useState<QrStatus | null>(null);
  const [payload, setPayload] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!server || disabled) return;
    getAuthPort().myQrStatus().then(setStatus).catch((e) => setErr(errText(e)));
  }, [server, disabled]);

  if (!server || disabled) return (
    <div className="tpanel" style={{ padding: 20 }}>
      <p className="signed" style={{ margin: 0 }}>{disabled
        ? "Only the teacher can see or replace their own card."
        : "Available when you sign in at college."}</p>
    </div>
  );
  const issue = async () => {
    setConfirm(false); setErr(null);
    try {
      const r = await getAuthPort().issueMyQr();
      setPayload(r.payload);
      setStatus(await getAuthPort().myQrStatus());
      say({ title: status?.hasCredential ? "New sign-in card ready" : "Sign-in card ready", body: status?.hasCredential ? "Your old card no longer works." : undefined });
    } catch (e) { setErr(errText(e)); }
  };
  // A card already made is shown again as it was: no need for a new one when it is lost.
  const show = async () => {
    setErr(null);
    try {
      const c = await getAuthPort().viewMyQr();
      if (c) setPayload(c.payload); else setErr("There is no card to show. Get a new one.");
    } catch (e) { setErr(errText(e)); }
  };
  const has = !!status?.hasCredential;
  const legacy = has && !status?.canShow;
  const facts = `Card issued ${status?.issuedAt ? longDay(status.issuedAt) : ""}${status?.lastUsedAt ? `, last used ${longDay(status.lastUsedAt)}` : ""}.`;
  return (
    <div className="tpanel card-id">
      {payload
        ? <QrCode payload={payload} size={148} title="Your sign-in card" />
        : <div className="card-blank" aria-hidden="true"><span>{has ? "Card issued" : "No card yet"}</span></div>}
      <div>
        <p>{payload
          ? "Keep it with your ID. Anyone holding it can sign in as you."
          : legacy
            ? `${facts} It was made before cards could be shown again, so get a new one once; after that it can always be shown.`
            : has
              ? `${facts} Lost the printout? Show it again here.`
              : "No card yet."}</p>
        <div className="acts">
          {payload
            ? <button className="tb sm" onClick={() => void printPage()}>Print</button>
            : has && !legacy
              ? <button className="tb sm primary" onClick={() => void show()}>Show my card</button>
              : <button className="tb sm primary" onClick={() => (has ? setConfirm(true) : void issue())}>{has ? "Get a new card" : "Get my card"}</button>}
          {has && !legacy && !confirm && <button className="tb sm" onClick={() => setConfirm(true)}>Get a new card</button>}
        </div>
        {confirm && (
          <div className="confirm">Your old card stops working straight away.
            <div className="acts">
              <button className="tb sm primary" onClick={() => void issue()}>Get a new card</button>
              <button className="tb sm" onClick={() => setConfirm(false)}>Keep the old one</button>
            </div>
          </div>
        )}
        {err && <p className="err" role="alert">{err}</p>}
      </div>
    </div>
  );
}
