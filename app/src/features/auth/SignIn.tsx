import { useState, useRef, useEffect, useCallback } from "react";
import { useStore } from "../../store/store";
import { Icon } from "../../ui/Icon";
import { useQrScanner } from "./useQrScanner";
import { CameraSwitch } from "./CameraSwitch";
import { BrandLoop } from "./BrandLoop";
import { FaceSignInPanel } from "../face/FaceSignInPanel";
import { onThisComputer } from "../face/computer";
import { loadEngine, modelsCached } from "../face/faceEngine";
import { listDevices } from "../face/deviceKey";
import { getAuthPort, isBackendDomain } from "../../data/domains/registry";
import type { User } from "../../domain/types";
import { looksLikeCard } from "./cardText";
import { BirthStep, UnlockStep } from "./BirthStep";
import { vaultOwner } from "../../native/vault";
import { keepsCopy } from "../../native/platform";
import { nextSignInStep, switchLinksShown, unlockAtOnce } from "../../native/phoneVault";

type QrState =
  | { stage: "idle" }
  | { stage: "reading" }
  | { stage: "verifying" }
  | { stage: "identified"; user: User }
  | { stage: "error"; message: string };

/**
 * On a computer already set up for face sign-in, start the face reader while the
 * page is being read, so pressing "face" scans at once. Only from this browser's
 * own copy of the models: a first visit never starts the big download by itself.
 */
async function warmFaceReader() {
  try {
    if ((await listDevices()).length && (await modelsCached())) await loadEngine();
  } catch {
    // The scan loads it again when asked, and says what went wrong then.
  }
}

export function SignIn() {
  const { signIn, signInWithQr, confirmBirth, unlockOnPhone } = useStore();
  const [username, setUsername] = useState("");
  // A new phone: the server holds the sign-in until the date of birth is given.
  const [birth, setBirth] = useState<{ challenge: string; name: string } | null>(null);
  // The phone's own saved sign-in, offered only when the sign-in just tried could not reach the college.
  const [owner, setOwner] = useState<Awaited<ReturnType<typeof vaultOwner>>>(null);
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [unlockError, setUnlockError] = useState("");
  const [scanned, setScanned] = useState<string | null>(null);
  // Which door the saved sign-in is opened by: the way the person just tried.
  const [unlockBy, setUnlockBy] = useState<"password" | "card">("password");
  useEffect(() => {
    if (!keepsCopy()) return;
    void vaultOwner().then(setOwner, () => {});
  }, []);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [qrMode, setQrMode] = useState(false);

  // Face sign-in is offered on computers and laptops only, and only when the server has it on.
  const [faceMode, setFaceMode] = useState(false);
  const [face, setFace] = useState<{ modelVersion: string } | null>(null);
  useEffect(() => {
    if (!onThisComputer() || !isBackendDomain("auth")) return;
    let live = true;
    getAuthPort().faceInfo().then(
      (info) => {
        if (!live || !info.available) return;
        setFace({ modelVersion: info.modelVersion });
        void warmFaceReader();
      },
      () => {},
    );
    return () => { live = false; };
  }, []);

  const [qrState, setQrState] = useState<QrState>({ stage: "idle" });
  const [manualCode, setManualCode] = useState("");
  const [showManual, setShowManual] = useState(false);
  const hiddenInputRef = useRef<HTMLInputElement | null>(null);
  const keyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resumeRef = useRef<(() => void) | null>(null);

  const processQrCode = useCallback(
    async (code: string) => {
      setQrState({ stage: "verifying" });
      let res: Awaited<ReturnType<typeof signInWithQr>>;
      try {
        res = await signInWithQr(code);
      } catch (err) {
        // A throw here used to leave the panel on "Verifying…" with the scanner
        // still latched, which reads as the reader having died.
        res = { ok: false, birth: undefined, unreachable: undefined, error: err instanceof Error ? err.message : "Could not reach the server" };
      }
      if (res.ok && res.user) {
        setQrState({ stage: "identified", user: res.user });
        // Hold for ~450ms so recognition is felt
        await new Promise((r) => setTimeout(r, 450));
      } else {
        const next = nextSignInStep(res, owner, { method: "card", code });
        if (next.step === "birth") {
          // A new phone: the card was good; the date of birth comes next.
          setQrState({ stage: "idle" });
          setQrMode(false);
          setBirth(next.birth);
        } else if (next.step === "unlock") {
          // The card owner's phone: the scanned code opens the saved sign-in with the date of birth.
          setQrState({ stage: "idle" });
          setQrMode(false);
          setScanned(code);
          setUnlockBy("card");
          setUnlockOpen(true);
        } else {
          setQrState({ stage: "error", message: next.step === "error" ? next.message : "That code was not recognised" });
          setTimeout(() => {
            setQrState({ stage: "idle" });
            // Without this the scanner stays latched and never reads another card.
            resumeRef.current?.();
          }, 2000);
        }
      }
    },
    [signInWithQr, owner]
  );

  const { videoRef, status: cameraStatus, errorMessage: cameraError, startCamera, stopCamera, resume, canSwitch, switching, switchCamera } =
    useQrScanner(processQrCode, qrMode);

  // Opening the panel is the request to scan — don't make them press a button first.
  useEffect(() => {
    if (qrMode && cameraStatus === "off") void startCamera();
  }, [qrMode, cameraStatus, startCamera]);

  resumeRef.current = resume;

  /**
   * How long the camera has been looking at nothing. A decoder can only read
   * what the lens resolves, so when a card refuses to scan the fix is nearly
   * always physical — too close for the webcam to focus, or glare across the
   * screen. Say so, in that order, instead of leaving someone waving a card.
   */
  const [hintLevel, setHintLevel] = useState(0);
  useEffect(() => {
    if (cameraStatus !== "active" || qrState.stage !== "idle") {
      setHintLevel(0);
      return;
    }
    const first = setTimeout(() => setHintLevel(1), 7000);
    const second = setTimeout(() => {
      setHintLevel(2);
      // Sixteen seconds in, stop making them find the way out on their own.
      setShowManual(true);
    }, 16000);
    return () => {
      clearTimeout(first);
      clearTimeout(second);
    };
  }, [cameraStatus, qrState.stage]);

  useEffect(() => {
    if (qrMode && hiddenInputRef.current) {
      hiddenInputRef.current.focus();
    }
  }, [qrMode]);

  const handleHiddenInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    if (!val) return;
    if (qrState.stage === "idle") {
      setQrState({ stage: "reading" });
    }

    if (keyTimerRef.current) clearTimeout(keyTimerRef.current);

    if (val.includes("\n") || val.includes("\r")) {
      const clean = val.trim();
      e.target.value = "";
      if (clean) processQrCode(clean);
      return;
    }

    keyTimerRef.current = setTimeout(() => {
      const clean = val.trim();
      e.target.value = "";
      if (looksLikeCard(clean)) {
        processQrCode(clean);
      }
    }, 120);
  };

  const submitPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    const res = await signIn(username, password);
    const next = nextSignInStep(res, owner, { method: "password", username });
    if (next.step === "birth") setBirth(next.birth);
    else if (next.step === "unlock") {
      setUnlockBy("password");
      setUnlockOpen(true);
      if (unlockAtOnce(owner, "password")) { await submitUnlock(password, null, "password"); return; }
    } else if (next.step === "error") setError(next.message);
    setBusy(false);
  };

  const submitBirth = async (date: string) => {
    if (!birth) return;
    setBusy(true);
    setError("");
    const res = await confirmBirth(birth.challenge, date);
    if (!res.ok) {
      // The held sign-in is used up whatever the answer: start again from the top.
      setBirth(null);
      setError(res.error || "Invalid username or password");
    }
    setBusy(false);
  };

  const submitUnlock = async (secret: string, birthDate: string | null, by: "password" | "card" = unlockBy) => {
    setBusy(true);
    setUnlockError("");
    const res = await unlockOnPhone(secret, birthDate, by);
    if (!res.ok) {
      setUnlockError(res.error);
      if (res.wiped) { setOwner(null); setUnlockOpen(false); setScanned(null); }
    }
    setBusy(false);
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (manualCode.trim()) {
      processQrCode(manualCode.trim());
    }
  };

  const showSwitch = switchLinksShown({ birth: !!birth, unlock: unlockOpen && !!owner });

  return (
    <div className="signin" data-ui-app="signin" data-ui-place="login">
      <BrandLoop />
      <div className="signin-form">
        <div className="signin-card">
          <h1>Sign in</h1>

          {error && <div className="err">{error}</div>}

          {birth ? (
            <BirthStep name={birth.name} busy={busy} onSubmit={(d) => void submitBirth(d)} onBack={() => { setBirth(null); setError(""); }} />
          ) : unlockOpen && owner ? (
            <UnlockStep
              name={owner.name} usesCard={unlockBy === "card"} needsDate={owner.kind === "student"} initial={unlockBy === "card" ? scanned ?? "" : password}
              busy={busy} error={unlockError} onSubmit={(s, d) => void submitUnlock(s, d)}
              onScan={unlockBy === "card" ? () => { setUnlockOpen(false); setQrMode(true); } : undefined}
            />
          ) : faceMode && face ? (
            <FaceSignInPanel modelVersion={face.modelVersion} onUsePassword={() => setFaceMode(false)} />
          ) : !qrMode ? (
            <form onSubmit={submitPassword}>
              <label className="field">
                <span>Username</span>
                <input autoFocus value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" />
              </label>
              <label className="field">
                <span>Password</span>
                <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
              </label>
              <button className="btn primary" style={{ width: "100%", justifyContent: "center" }} disabled={busy}>
                {busy ? "Checking…" : "Sign in"}
              </button>
            </form>
          ) : (
            <div className="qr-panel" aria-live="polite">
              <input
                ref={hiddenInputRef}
                className="qr-hidden-input"
                aria-hidden="true"
                onChange={handleHiddenInputChange}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && hiddenInputRef.current) {
                    const val = hiddenInputRef.current.value.trim();
                    hiddenInputRef.current.value = "";
                    if (val) processQrCode(val);
                  }
                }}
              />

              <div className={`qr-target stage-${qrState.stage}`}>
                {/* The video stays mounted whatever the status: the stream is attached
                    to this element, and unmounting it is what used to leave the box
                    blank with the camera running. */}
                <video
                  ref={videoRef}
                  className="qr-video"
                  playsInline
                  muted
                  autoPlay
                  data-live={cameraStatus === "active"}
                />
                {cameraStatus === "active" ? (
                  <div className="qr-reticle" />
                ) : (
                  <div className="qr-placeholder">
                    <div className="qr-ring" />
                    <Icon name="grid" size={32} />
                  </div>
                )}
                <CameraSwitch over status={cameraStatus} canSwitch={canSwitch} switching={switching} onSwitch={() => void switchCamera()} />
              </div>

              <div className="qr-status-area">
                {qrState.stage === "idle" && (
                  <div className="qr-status-msg">
                    {cameraStatus === "active"
                      ? hintLevel === 0
                        ? "Hold the code inside the frame — any angle is fine"
                        : hintLevel === 1
                          ? "Still looking. Move it a little further back, an arm's length or so, and hold it still."
                          : "Try turning the card away from the light, or type the code printed under it."
                      : cameraStatus === "starting"
                        ? "Starting the camera…"
                        : "Ready for your code."}
                  </div>
                )}
                {qrState.stage === "reading" && <div className="qr-status-msg">Reading code…</div>}
                {qrState.stage === "verifying" && <div className="qr-status-msg">Verifying code…</div>}
                {qrState.stage === "identified" && (
                  <div className="qr-identified">
                    <div className="name">Welcome back, {qrState.user.name}</div>
                    <span className="pill mono uppercase">{qrState.user.role}</span>
                  </div>
                )}
                {qrState.stage === "error" && <div className="qr-error">{qrState.message}</div>}
              </div>

              {cameraStatus !== "active" && (
                <div className="qr-camera-controls">
                  <button
                    type="button"
                    className="btn sm ghost"
                    onClick={startCamera}
                    disabled={cameraStatus === "starting"}
                  >
                    <Icon name="eye" size={14} />{" "}
                    {cameraStatus === "starting"
                      ? "Starting camera…"
                      : cameraStatus === "off"
                        ? "Start camera"
                        : "Try the camera again"}
                  </button>

                  {cameraError && <div className="qr-camera-err">{cameraError}</div>}
                </div>
              )}

              <div className="qr-manual-section">
                <button
                  type="button"
                  className="btn link sm"
                  onClick={() => setShowManual(!showManual)}
                >
                  {showManual ? "Hide" : "No camera? Type the code on your card"}
                </button>
                {showManual && (
                  <form onSubmit={handleManualSubmit} className="qr-manual-form">
                    <label className="field">
                      <span>Code on your card</span>
                      <input
                        value={manualCode}
                        onChange={(e) => setManualCode(e.target.value)}
                        placeholder="The code printed under the QR"
                        autoCapitalize="characters"
                        autoComplete="off"
                        spellCheck={false}
                      />
                    </label>
                    <button type="submit" className="btn sm primary" disabled={!manualCode.trim()}>
                      Submit
                    </button>
                  </form>
                )}
              </div>
            </div>
          )}

          {showSwitch && <button
            type="button"
            className="btn ghost"
            style={{ width: "100%", justifyContent: "center", marginTop: 10 }}
            onClick={() => {
              // One camera at a time: leaving face sign-in closes it (its panel stops it on unmount).
              setFaceMode(false);
              setQrMode(!qrMode);
              if (qrMode) stopCamera();
            }}
            aria-pressed={qrMode}
          >
            <Icon name="grid" size={14} /> {qrMode && !faceMode ? "Use a password instead" : "Sign in with a QR code"}
          </button>}

          {showSwitch && face && (
            <button
              type="button"
              className="btn ghost"
              style={{ width: "100%", justifyContent: "center", marginTop: 6 }}
              aria-pressed={faceMode}
              onClick={() => {
                if (qrMode) stopCamera();
                setQrMode(false);
                setFaceMode(!faceMode);
              }}
            >
              <Icon name="eye" size={14} /> {faceMode ? "Use a password instead" : "Sign in with your face"}
            </button>
          )}

          <div className="hint">
            Forgot your password? Ask the college office for a new one, or sign in with your card.
          </div>
        </div>
      </div>
    </div>
  );
}
