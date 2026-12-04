import { useCallback, useEffect, useRef, useState } from "react";
import { useStore } from "../../store/store";
import { getAuthPort } from "../../data/domains/registry";
import type { User } from "../../domain/types";
import { buildRequest, listDevices } from "./deviceKey";
import { FaceScanner } from "./FaceScanner";
import { useFaceScan, type ScanResult } from "./useFaceScan";

type After =
  | { stage: "waiting" }
  | { stage: "checking" }
  | { stage: "identified"; user: User }
  | { stage: "failed"; message: string };

/** Signing in with a face: the twin of the QR panel. The scan runs here; the server decides. */
export function FaceSignInPanel({ modelVersion, onUsePassword }: { modelVersion: string; onUsePassword: () => void }) {
  const { signInWithFace } = useStore();
  const [after, setAfter] = useState<After>({ stage: "waiting" });

  const decide = useCallback(
    async ({ templates }: ScanResult) => {
      setAfter({ stage: "checking" });
      try {
        const devices = await listDevices();
        if (!devices.length) {
          setAfter({
            stage: "failed",
            message: "This computer is not set up for face sign-in yet. Sign in with your password, then set it up under My account.",
          });
          return;
        }
        const { nonce } = await getAuthPort().faceChallenge();
        const res = await signInWithFace(await buildRequest(devices, nonce, modelVersion, templates));
        if (res.ok && res.user) setAfter({ stage: "identified", user: res.user });
        else setAfter({ stage: "failed", message: res.error || "That face was not recognised" });
      } catch (err) {
        setAfter({ stage: "failed", message: err instanceof Error ? err.message : "Could not reach the server" });
      }
    },
    [signInWithFace, modelVersion],
  );

  const scan = useFaceScan({ need: 4, onDone: (r) => void decide(r) });

  // Opening the panel is the request to scan, like the card reader.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void scan.begin();
  }, [scan]);

  const again = () => {
    setAfter({ stage: "waiting" });
    scan.reset();
    void scan.begin();
  };

  const override =
    after.stage === "checking"
      ? ({ stage: "checking", line: "Checking…" } as const)
      : after.stage === "identified"
        ? ({
            stage: "identified",
            line: (
              <span className="face-who">
                <b>Signed in as {after.user.name}</b>
                <span className="pill mono uppercase">{after.user.role}</span>
              </span>
            ),
          } as const)
        : after.stage === "failed"
          ? ({ stage: "failed", line: after.message } as const)
          : undefined;

  const failed = after.stage === "failed" || scan.view.stage === "failed";

  return (
    <div className="qr-panel" aria-live="polite">
      <FaceScanner scan={scan} override={override} />
      {failed && (
        <div className="face-actions" style={{ justifyContent: "center" }}>
          <button type="button" className="btn sm primary" onClick={again}>Try again</button>
          <button type="button" className="btn sm ghost" onClick={onUsePassword}>Use a password instead</button>
        </div>
      )}
    </div>
  );
}
