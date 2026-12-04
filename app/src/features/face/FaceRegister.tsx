import { useCallback, useEffect, useState, type ReactNode } from "react";
import { getAuthPort } from "../../data/domains/registry";
import type { OwnFaceStatus } from "../../data/domains/auth/authPort";
import { describeThisComputer, encodeTemplate, forgetDevice, listDevices, newKeyPair, saveDevice } from "./deviceKey";
import { FaceScanner } from "./FaceScanner";
import { onThisComputer } from "./computer";
import { useFaceScan, type ScanResult } from "./useFaceScan";
import "./face.css";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

/** The two skins (office shell, teacher app) differ only in their button classes. */
const BUTTONS = {
  office: { plain: "btn sm", primary: "btn sm primary", ghost: "btn sm ghost", danger: "btn sm danger" },
  teacher: { plain: "tb sm", primary: "tb sm primary", ghost: "tb sm", danger: "tb sm danger" },
} as const;

type Stage = "list" | "form" | "scan" | "saving";

/**
 * Set up face sign-in on this computer, see where it is set up, and take it away.
 * Shown on computers and laptops only; on a phone or tablet it is not offered at all.
 * The picture is never kept or sent: the scan makes face templates here and only
 * those go to the server, together with a key this computer made for itself.
 */
export function FaceRegister({ skin, onChanged }: { skin: keyof typeof BUTTONS; onChanged?: (message: string) => void }) {
  const k = BUTTONS[skin];
  const [computer] = useState(onThisComputer);
  const [status, setStatus] = useState<OwnFaceStatus | null>(null);
  const [here, setHere] = useState<Set<string>>(new Set());
  const [stage, setStage] = useState<Stage>("list");
  const [password, setPassword] = useState("");
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const refresh = useCallback(async () => {
    const [s, devices] = await Promise.all([getAuthPort().myFaceStatus(), listDevices()]);
    setStatus(s);
    setHere(new Set(devices.map((d) => d.deviceId)));
  }, []);

  useEffect(() => {
    if (!computer) return;
    refresh().catch((e) => setError(errText(e)));
  }, [computer, refresh]);

  const save = useCallback(
    async ({ templates, quality }: ScanResult) => {
      if (!status) return;
      setStage("saving");
      try {
        const { privateKey, publicKey } = await newKeyPair();
        const label = describeThisComputer();
        const { deviceId } = await getAuthPort().registerMyFace({
          password,
          modelVersion: status.modelVersion,
          dtype: "f32",
          templates: templates.map(encodeTemplate),
          quality,
          noticeVersion: status.noticeVersion,
          consent: true,
          deviceLabel: label,
          publicKey,
        });
        try {
          await saveDevice({ deviceId, label, privateKey, publicKey, createdAt: Date.now() });
        } catch {
          // The server now holds a place this browser cannot use; undo it rather than leave it.
          await getAuthPort().forgetMyFaceDevice(deviceId).catch(() => {});
          throw new Error("This browser would not keep the key for face sign-in, so it was not set up. Check that it allows site data.");
        }
        setPassword("");
        setConsent(false);
        setStage("list");
        await refresh();
        onChanged?.("Face sign-in is set up on this computer");
      } catch (e) {
        setError(errText(e));
        setStage("form");
      }
    },
    [status, password, refresh, onChanged],
  );

  const scan = useFaceScan({ need: 5, onDone: (r) => void save(r) });

  // Not offered on phones and tablets, nor where the server has it switched off: no heading either.
  if (!computer) return null;
  if (!status) return error ? wrap(skin, <p className="face-err" role="alert">{error}</p>) : null;
  if (!status.available) return null;

  if (status.blockedBecause) {
    return wrap(skin, <div className="face-reg"><p>{status.blockedBecause}</p></div>);
  }
  if (status.defaultPassword) {
    return wrap(skin, <div className="face-reg"><p>Choose a new password first. Face sign-in can be set up once you have one of your own.</p></div>);
  }

  const startScan = () => {
    setError(null);
    setStage("scan");
    scan.reset();
    void scan.begin();
  };
  const leaveScan = () => {
    scan.cancel();
    setStage("form");
  };

  const forget = async (id: string) => {
    setError(null);
    try {
      await getAuthPort().forgetMyFaceDevice(id);
      await forgetDevice(id);
      await refresh();
      onChanged?.("That computer was removed");
    } catch (e) {
      setError(errText(e));
    }
  };
  const removeAll = async () => {
    setError(null);
    try {
      const ids = status.devices.map((d) => d.id);
      await getAuthPort().removeMyFace();
      await Promise.all(ids.map(forgetDevice));
      setConfirmRemove(false);
      await refresh();
      onChanged?.("Your face was removed");
    } catch (e) {
      setError(errText(e));
    }
  };

  const canSetUpHere = !status.devices.some((d) => here.has(d.id));

  return wrap(skin, (
    <div className="face-reg">
      {stage === "list" && (
        <>
          <p>
            {status.registered
              ? "You can sign in by looking at the camera on the computers below."
              : "Sign in by looking at the camera, on this computer, instead of typing a password. Your face is read here on the computer; the picture is never sent or kept."}
          </p>

          {status.devices.length > 0 && (
            <ul className="face-devices">
              {status.devices.map((d) => (
                <li key={d.id}>
                  <div className="grow">
                    <b>{d.label}{here.has(d.id) ? " (this computer)" : ""}</b>
                    <span>Set up {day(d.createdAt)}{d.lastUsedAt ? `, last used ${day(d.lastUsedAt)}` : ", not used yet"}</span>
                  </div>
                  <button type="button" className={k.ghost} onClick={() => void forget(d.id)}>Forget</button>
                </li>
              ))}
            </ul>
          )}

          <div className="face-actions">
            {canSetUpHere && (
              <button type="button" className={k.primary} onClick={() => { setError(null); setStage("form"); }}>
                {status.registered ? "Set up on this computer too" : "Set up face sign-in"}
              </button>
            )}
            {status.registered && !confirmRemove && (
              <button type="button" className={k.plain} onClick={() => setConfirmRemove(true)}>Remove my face</button>
            )}
          </div>

          {confirmRemove && (
            <div className="face-confirm">
              <span>This deletes your face from the server and from every computer above. You can set it up again any time.</span>
              <div className="face-actions">
                <button type="button" className={k.danger} onClick={() => void removeAll()}>Remove my face</button>
                <button type="button" className={k.plain} onClick={() => setConfirmRemove(false)}>Keep it</button>
              </div>
            </div>
          )}
        </>
      )}

      {stage === "form" && (
        <form
          className="face-reg"
          onSubmit={(e) => { e.preventDefault(); if (password && consent) startScan(); }}
        >
          <label className="face-field">
            Your password
            <input type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <label className="face-consent">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            <span>
              I agree that my face is read on this computer and kept as a set of numbers on the college server, only to sign me
              in and, if I teach, to mark me in at the attendance desk. The picture is not kept. I can remove it any time here, and it is removed if my password is reset or my account is
              switched off.
            </span>
          </label>
          <p className="face-note">The scan takes a few seconds. Face the camera in good light, then turn your head a little to one side and back.</p>
          <div className="face-actions">
            <button type="submit" className={k.primary} disabled={!password || !consent}>Start the scan</button>
            <button type="button" className={k.plain} onClick={() => { setStage("list"); setPassword(""); setConsent(false); }}>Cancel</button>
          </div>
        </form>
      )}

      {(stage === "scan" || stage === "saving") && (
        <>
          <FaceScanner scan={scan} override={stage === "saving" ? { stage: "checking", line: "Saving…" } : undefined} />
          {stage === "scan" && (
            <div className="face-actions" style={{ justifyContent: "center" }}>
              <button type="button" className={k.plain} onClick={leaveScan}>Cancel</button>
            </div>
          )}
        </>
      )}

      {error && <p className="face-err" role="alert">{error}</p>}
    </div>
  ));
}

/** The section around it, in each skin's own words: office page or teacher settings. */
function wrap(skin: keyof typeof BUTTONS, body: ReactNode) {
  if (skin === "office") {
    return (
      <>
        <div className="section-head"><h2>Sign in with my face</h2></div>
        <div className="panel panel-pad">{body}</div>
      </>
    );
  }
  return (
    <section id="s-face"><h2>Sign in with your face</h2>
      <p className="sd">Look at the camera on this computer instead of typing a password.</p>
      <div className="tpanel">{body}</div>
    </section>
  );
}
