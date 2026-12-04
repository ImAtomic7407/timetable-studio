import { Fragment, useEffect, useMemo, useState, type FormEvent } from "react";
import { useStore } from "../../store/store";
import { apiRequest, getToken } from "../../data/api/apiClient";
import { hashPassword } from "../../domain/auth";
import { passwordProblem } from "./password";
import { FaceRegister } from "../face/FaceRegister";
import { getAuthPort, isBackendDomain } from "../../data/domains/registry";
import type { QrStatus } from "../../data/domains/auth/authPort";
import { QrCardModal, type CardSource } from "./QrCardModal";
import { Modal } from "../../ui/Modal";
import { Icon } from "../../ui/Icon";
import { ping, setSoundsOn, soundsOn } from "../../ui/sound";
import { roleBlurb, roleLabel } from "../../domain/auth";
import { describeTeachingDays } from "../../ui/WeekTable";
import { loadCsSchoolConfig } from "../../domain/types";
import type { ThemePref } from "../../domain/types";
import { NotifySwitches, staffSwitches } from "../notifications/NotifySwitches";

const THEMES: { id: ThemePref; icon: "sun" | "moon" | "device"; label: string; blurb: string }[] = [
  { id: "light", icon: "sun", label: "Light", blurb: "Plain and open, like ordinary office software" },
  { id: "dark", icon: "moon", label: "Dark", blurb: "Easier on the eyes over a long editing session" },
  { id: "auto", icon: "device", label: "Match device", blurb: "Follows this computer's or phone's own setting" },
];

export function SettingsPage() {
  const { snap, resetAll, changePassword, permitted, effectiveUser, themePref, setTheme, activeTimetable, toast, impersonating } = useStore();
  const [sounds, setSounds] = useState(soundsOn);
  const [confirm, setConfirm] = useState(false);
  const [pw, setPw] = useState("");
  const [pwNow, setPwNow] = useState("");
  const [pwAgain, setPwAgain] = useState("");
  const [pwMsg, setPwMsg] = useState<string | null>(null);
  const [pwBusy, setPwBusy] = useState(false);
  const onServer = !!getToken();

  // With a server session the server holds the password, so it is changed there; the local copy is only for the offline version.
  const submitPassword = async (e: FormEvent) => {
    e.preventDefault();
    const bad = passwordProblem(pwNow, pw, pwAgain);
    setPwMsg(bad);
    if (bad || pwBusy) return;
    setPwBusy(true);
    try {
      if (onServer) {
        await apiRequest<void>("/api/auth/me/password", { method: "POST", body: JSON.stringify({ current: pwNow, next: pw }) });
        toast("Password changed", "ok");
      } else {
        if (effectiveUser && (await hashPassword(pwNow)) !== effectiveUser.passwordHash) { setPwMsg("That is not your current password."); return; }
        await changePassword(pw);
      }
      setPw(""); setPwNow(""); setPwAgain("");
    } catch (err) {
      setPwMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setPwBusy(false);
    }
  };

  // Your own card. Everyone has one, so this sits on every role's account page.
  const cardsLive = isBackendDomain("auth");
  const [card, setCard] = useState<QrStatus | null>(null);
  const [cardOpen, setCardOpen] = useState(false);
  const [cardError, setCardError] = useState<string | null>(null);
  const cardSource = useMemo<CardSource>(() => {
    const port = getAuthPort();
    return { status: () => port.myQrStatus(), view: () => port.viewMyQr(), issue: () => port.issueMyQr() };
  }, []);

  useEffect(() => {
    if (!cardsLive) return;
    let live = true;
    getAuthPort().myQrStatus()
      .then((s) => { if (live) setCard(s); })
      .catch((err) => { if (live) setCardError(err instanceof Error ? err.message : String(err)); });
    return () => { live = false; };
  }, [cardsLive, cardOpen]);

  if (!snap) return null;

  const isDev = permitted("users.manage");
  const grid = activeTimetable?.config.grid ?? loadCsSchoolConfig().grid;

  return (
    <div className="page scroll narrow">
      <h1>{isDev ? "Settings" : "My account"}</h1>
      <p className="lede">How the system looks to you, the teaching day, and your password.</p>

      <div className="section-head"><h2>Appearance</h2></div>
      <div className="panel panel-pad">
        <div className="opts">
          {THEMES.map((t) => (
            <button key={t.id} className="opt" aria-pressed={themePref === t.id}
                    onClick={() => setTheme(t.id)}>
              <span className="opt-ico"><Icon name={t.icon} size={14} /></span>
              <span className="opt-text"><b>{t.label}</b><i>{t.blurb}</i></span>
            </button>
          ))}
        </div>
        <p className="ctl-hint">Kept on your account, so you get the same one wherever you sign in.</p>
        <label className="check" style={{ marginTop: 14 }}>
          <input type="checkbox" checked={sounds}
                 onChange={(e) => { setSoundsOn(e.target.checked); setSounds(e.target.checked); if (e.target.checked) setTimeout(ping, 80); }} />
          Sounds: a soft click when you press, a ping when a notice arrives (kept on this device)
        </label>
      </div>

      {effectiveUser && (
        <>
          <div className="section-head"><h2>Your account</h2></div>
          <div className="panel panel-pad">
            <dl className="kv">
              <div><dt>Signed in as</dt><dd className="mono">{effectiveUser.username}</dd></div>
              <div><dt>Role</dt>
                <dd>{roleLabel[effectiveUser.role]}<span className="sub">{roleBlurb[effectiveUser.role]}</span></dd></div>
            </dl>
            <form className="row-end" onSubmit={submitPassword}>
              <label className="field"><span>Current password</span>
                <input type="password" autoComplete="current-password" value={pwNow} onChange={(e) => setPwNow(e.target.value)} /></label>
              <label className="field"><span>New password</span>
                <input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)}
                       placeholder="At least 8 characters" /></label>
              <label className="field"><span>New password again</span>
                <input type="password" autoComplete="new-password" value={pwAgain} onChange={(e) => setPwAgain(e.target.value)} /></label>
              <button className="btn primary" type="submit" disabled={pwBusy}>{pwBusy ? "Changing…" : "Change"}</button>
            </form>
            {pwMsg && <p className="ctl-hint" role="alert" style={{ color: "var(--danger)" }}>{pwMsg}</p>}
            {onServer && <p className="ctl-hint">Your other devices will ask you to sign in again, and any face you set up is removed so you can set it up afresh.</p>}
          </div>
        </>
      )}

      {effectiveUser && onServer && (
        <>
          <div className="section-head"><h2>Notifications</h2></div>
          <div className="panel panel-pad"><NotifySwitches source={staffSwitches} locked={!!impersonating} /></div>
        </>
      )}

      {effectiveUser && cardsLive && (
        <>
          <div className="section-head"><h2>My sign-in card</h2></div>
          <div className="panel panel-pad">
            <dl className="kv">
              <div><dt>Card</dt>
                <dd>{card?.hasCredential ? "Active" : "None issued yet"}</dd></div>
              <div><dt>Issued</dt>
                <dd className="mono">{card?.issuedAt ? new Date(card.issuedAt).toLocaleString() : "—"}</dd></div>
              <div><dt>Last used</dt>
                <dd className="mono">{card?.lastUsedAt ? new Date(card.lastUsedAt).toLocaleString() : "Never"}</dd></div>
            </dl>
            <p className="ctl-hint">
              Show your card at sign-in instead of typing a password. A card you already have can be shown again here, so a lost printout needs no new one.
            </p>
            {cardError && <p className="note bad" role="alert">{cardError}</p>}
            <div className="row-end">
              <button className="btn" onClick={() => setCardOpen(true)}>{card?.hasCredential ? "Show my card" : "Make my card"}</button>
            </div>
          </div>
          {cardOpen && (
            <QrCardModal title="My sign-in card" name={effectiveUser.name} line={roleLabel[effectiveUser.role]}
                         source={cardSource} onClose={() => setCardOpen(false)} />
          )}
        </>
      )}

      {effectiveUser && cardsLive && <FaceRegister skin="office" />}

      <div className="section-head"><h2>The teaching day</h2></div>
      <div className="panel panel-pad">
        <dl className="kv">
          {grid.periods.map((p, i) => (
            <Fragment key={p.n}>
              <div><dt>Period {p.n}</dt><dd className="mono">{p.start}–{p.end}</dd></div>
              {p.n === grid.lunchAfter && grid.periods[i + 1] && (
                <div className="muted"><dt>Lunch</dt><dd className="mono">{p.end}–{grid.periods[i + 1].start}</dd></div>
              )}
            </Fragment>
          ))}
        </dl>
        <p className="ctl-hint">{describeTeachingDays(grid)}</p>
      </div>

      {isDev && (
        <>
          <div className="section-head"><h2>Data</h2></div>
          <div className="panel panel-pad">
            <p style={{ marginTop: 0 }}>
              This build runs on the mock adapter: everything lives in this browser and syncs between tabs.
              Point <code className="mono">data/adapter/index.ts</code> at the HTTP adapter when the API is up,
              and nothing above it changes.
            </p>
            <button className="btn danger" onClick={() => setConfirm(true)}>Reset to the seeded semester</button>
          </div>
        </>
      )}

      {confirm && (
        <Modal title="Reset everything?" subtitle="Every draft, edit and account change goes back to the seed."
               onClose={() => setConfirm(false)}
               footer={
                 <>
                   <button className="btn ghost" onClick={() => setConfirm(false)}>Cancel</button>
                   <button className="btn danger" onClick={async () => { await resetAll(); setConfirm(false); }}>Reset</button>
                 </>
               }>
          <p className="muted" style={{ margin: 0 }}>
            {snap.timetables.length} saved timetables will be discarded.
          </p>
        </Modal>
      )}
    </div>
  );
}
