import { Fragment, useEffect, useState } from "react";
import { useStore } from "../../store/store";
import { QrCode } from "../../ui/QrCode";
import { getAuthPort, isBackendDomain } from "../../data/domains/registry";
import type { QrStatus } from "../../data/domains/auth/authPort";
import { Modal } from "../../ui/Modal";
import { Icon } from "../../ui/Icon";
import { ping, setSoundsOn, soundsOn } from "../../ui/sound";
import { roleBlurb, roleLabel } from "../../domain/auth";
import { describeTeachingDays } from "../../ui/WeekTable";
import { loadCsSchoolConfig } from "../../domain/types";
import type { Theme } from "../../domain/types";

const THEMES: { id: Theme; icon: "sun" | "moon"; label: string; blurb: string }[] = [
  { id: "light", icon: "sun", label: "Light", blurb: "Plain and open, like ordinary office software" },
  { id: "dark", icon: "moon", label: "Dark", blurb: "Easier on the eyes over a long editing session" },
];

export function SettingsPage() {
  const { snap, resetAll, changePassword, permitted, effectiveUser, theme, setTheme, activeTimetable } = useStore();
  const [sounds, setSounds] = useState(soundsOn);
  const [confirm, setConfirm] = useState(false);
  const [pw, setPw] = useState("");

  // Your own card. Everyone has one, so this sits on every role's account page.
  const cardsLive = isBackendDomain("auth");
  const [card, setCard] = useState<QrStatus | null>(null);
  const [cardPayload, setCardPayload] = useState<string | null>(null);
  const [cardBusy, setCardBusy] = useState(false);
  const [cardError, setCardError] = useState<string | null>(null);

  useEffect(() => {
    if (!cardsLive) return;
    let live = true;
    getAuthPort().myQrStatus()
      .then((s) => { if (live) setCard(s); })
      .catch((err) => { if (live) setCardError(err instanceof Error ? err.message : String(err)); });
    return () => { live = false; };
  }, [cardsLive]);

  const issueMyCard = async () => {
    setCardBusy(true);
    setCardError(null);
    try {
      const res = await getAuthPort().issueMyQr();
      setCardPayload(res.payload);
      setCard(await getAuthPort().myQrStatus());
    } catch (err) {
      setCardError(err instanceof Error ? err.message : String(err));
    } finally {
      setCardBusy(false);
    }
  };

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
            <button key={t.id} className="opt" aria-pressed={theme === t.id}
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
            <div className="row-end">
              <label className="field"><span>New password</span>
                <input type="password" value={pw} onChange={(e) => setPw(e.target.value)}
                       placeholder="At least 8 characters" /></label>
              <button className="btn primary" disabled={pw.length < 8}
                      onClick={async () => { await changePassword(pw); setPw(""); }}>Change</button>
            </div>
          </div>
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

            {cardPayload ? (
              <div className="my-card">
                <QrCode payload={cardPayload} size={200} title={`Sign-in card for ${effectiveUser.name}`} />
                <div>
                  <p style={{ marginTop: 0 }}>
                    <b>Shown once.</b> Print it or photograph it now — closing this page does not bring it back.
                    Anyone holding it signs in as you, so keep it to yourself; if it goes missing, issue a new
                    one here and the old one stops working.
                  </p>
                  <button className="btn sm" onClick={() => window.print()}>Print</button>
                </div>
              </div>
            ) : (
              <p className="ctl-hint" style={{ marginTop: 0 }}>
                Show your card at sign-in instead of typing a password.
                {card?.hasCredential
                  ? " Issuing a new one stops your current card working — including any card already printed for you."
                  : " You do not have one yet."}
              </p>
            )}

            {cardError && <p className="err" style={{ marginBottom: 0 }}>{cardError}</p>}

            <div className="row-end">
              <button className="btn primary" onClick={issueMyCard} disabled={cardBusy}>
                {cardBusy ? "Issuing…" : card?.hasCredential ? "Issue a new card" : "Issue my card"}
              </button>
            </div>
          </div>
        </>
      )}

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
