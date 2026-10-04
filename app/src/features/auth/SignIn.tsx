import { useState, useRef, useEffect, useCallback } from "react";
import { useStore } from "../../store/store";
import { Icon } from "../../ui/Icon";
import { useQrScanner } from "./useQrScanner";
import type { User } from "../../domain/types";

type QrState =
  | { stage: "idle" }
  | { stage: "reading" }
  | { stage: "verifying" }
  | { stage: "identified"; user: User }
  | { stage: "error"; message: string };

export function SignIn() {
  const { signIn, signInWithQr } = useStore();
  const [username, setUsername] = useState("dev");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [qrMode, setQrMode] = useState(false);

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
        res = { ok: false, error: err instanceof Error ? err.message : "Could not reach the server" };
      }
      if (res.ok && res.user) {
        setQrState({ stage: "identified", user: res.user });
        // Hold for ~450ms so recognition is felt
        await new Promise((r) => setTimeout(r, 450));
      } else {
        setQrState({ stage: "error", message: res.error || "That code was not recognised" });
        setTimeout(() => {
          setQrState({ stage: "idle" });
          // Without this the scanner stays latched and never reads another card.
          resumeRef.current?.();
        }, 2000);
      }
    },
    [signInWithQr]
  );

  const { videoRef, status: cameraStatus, errorMessage: cameraError, startCamera, stopCamera, resume } =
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
      if (clean.startsWith("CTS")) {
        processQrCode(clean);
      }
    }, 120);
  };

  const submitPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    const res = await signIn(username, password);
    if (!res.ok) setError(res.error ?? "Could not sign in");
    setBusy(false);
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (manualCode.trim()) {
      processQrCode(manualCode.trim());
    }
  };

  return (
    <div className="signin">
      <div className="signin-card">
        <span className="crest" style={{ width: 34, height: 34, fontSize: 15 }}>T</span>
        <h1>Timetable Studio</h1>
        <p className="lede">Sign in and the system opens on what your role is responsible for.</p>

        {error && <div className="err">{error}</div>}

        {!qrMode ? (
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
                      placeholder="e.g. K7QM-3XRD-9PLA"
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

        <button
          type="button"
          className="btn ghost"
          style={{ width: "100%", justifyContent: "center", marginTop: 10 }}
          onClick={() => {
            setQrMode(!qrMode);
            if (qrMode) stopCamera();
          }}
          aria-pressed={qrMode}
        >
          <Icon name="grid" size={14} /> {qrMode ? "Use a password instead" : "Sign in with a QR code"}
        </button>

        <div className="hint">
          Three kinds of account. Every password is the username with{" "}
          <code>123</code> after it — <code>dev</code> / <code>dev123</code>.
          <br />
          <code>dev</code> builds and publishes. <code>registrar</code> reads everything.
          Each teacher has their own login (<code>ravi</code> / <code>ravi123</code>).
        </div>
      </div>
    </div>
  );
}
