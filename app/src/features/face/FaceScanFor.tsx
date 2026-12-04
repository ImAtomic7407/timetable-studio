import { useCallback, useEffect, useState } from "react";
import { Modal } from "../../ui/Modal";
import { getAuthPort } from "../../data/domains/registry";
import type { OwnFaceStatus } from "../../data/domains/auth/authPort";
import { describeThisComputer, encodeTemplate, forgetDevicesOf, saveDevice, sharedComputerKey } from "./deviceKey";
import { FaceScanner } from "./FaceScanner";
import { onThisComputer } from "./computer";
import { useFaceScan, type ScanResult } from "./useFaceScan";
import "./face.css";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Stage = "form" | "scan" | "saving";
export type FaceFor = { id: string; name: string };

/**
 * The developer sets or changes a person's face on their account, the way a card is
 * issued. Only the developer's own password is asked for; a face already there is
 * replaced. The face is read on this computer, so the person can sign in by face here
 * and on any computer they set up before. Only face templates go to the server, never
 * a picture.
 */
export function FaceScanFor({ person, hasFace, onClose, onChanged }: {
  person: FaceFor;
  hasFace: boolean;
  onClose: () => void;
  onChanged: (message: string) => void;
}) {
  const [computer] = useState(onThisComputer);
  const [status, setStatus] = useState<OwnFaceStatus | null>(null);
  const [stage, setStage] = useState<Stage>("form");
  const [adminPassword, setAdminPassword] = useState("");
  const [label, setLabel] = useState(describeThisComputer);
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  useEffect(() => {
    getAuthPort().myFaceStatus().then(setStatus, (e) => setError(errText(e)));
  }, []);

  const save = useCallback(
    async ({ templates, quality }: ScanResult) => {
      if (!status) return;
      setStage("saving");
      try {
        const { privateKey, publicKey } = await sharedComputerKey();
        const { deviceId } = await getAuthPort().registerFaceFor(person.id, {
          adminPassword,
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
          await saveDevice({ deviceId, label, privateKey, publicKey, createdAt: Date.now(), shared: true, ownerId: person.id });
        } catch {
          // The server now holds a face this browser cannot sign in with; take it back rather than leave it.
          await getAuthPort().removeFaceOf(person.id).catch(() => {});
          throw new Error("This browser would not keep the key for face sign-in, so nothing was set up. Check that it allows site data.");
        }
        onChanged(hasFace ? `${person.name}'s face was changed` : `${person.name}'s face is set up`);
        onClose();
      } catch (e) {
        setError(errText(e));
        setStage("form");
      }
    },
    [status, adminPassword, label, person, hasFace, onChanged, onClose],
  );

  const scan = useFaceScan({ need: 5, onDone: (r) => void save(r) });

  const ready = Boolean(status?.available) && adminPassword && label.trim() && consent;
  const startScan = () => {
    if (!ready) return;
    setError(null);
    setStage("scan");
    scan.reset();
    void scan.begin();
  };
  const leaveScan = () => {
    scan.cancel();
    setStage("form");
  };
  const close = () => {
    scan.cancel();
    onClose();
  };

  const remove = async () => {
    setError(null);
    try {
      await getAuthPort().removeFaceOf(person.id);
      await forgetDevicesOf(person.id);
      onChanged(`${person.name}'s face was removed`);
      onClose();
    } catch (e) {
      setError(errText(e));
    }
  };

  const busy = stage !== "form";
  // "Mr. Aarav Kumar" is addressed as Aarav.
  const first = person.name.replace(/^(mr|mrs|ms|miss|dr|prof)\.?\s+/i, "").split(" ")[0] || person.name;

  return (
    <Modal
      title={`Face — ${person.name}`}
      subtitle={hasFace ? "This account has a face. A new scan replaces it." : "Scan this person's face for their account."}
      onClose={close}
      footer={
        <>
          <button type="button" className="btn sm ghost" onClick={close} disabled={stage === "saving"}>Close</button>
          {computer && stage === "form" && (
            <button type="submit" form="face-scan-for" className="btn sm primary" disabled={!ready}>
              {hasFace ? "Scan the new face" : "Start the scan"}
            </button>
          )}
          {stage === "scan" && <button type="button" className="btn sm" onClick={leaveScan}>Cancel the scan</button>}
        </>
      }
    >
      <div className="face-reg">
        {status && !status.available && <p>Face sign-in is switched off on the server.</p>}

        {hasFace && stage === "form" && (
          <>
            {!confirmRemove ? (
              <div className="face-actions">
                <button type="button" className="btn sm" onClick={() => setConfirmRemove(true)}>Remove face</button>
              </div>
            ) : (
              <div className="face-confirm">
                <span>This deletes {first}'s face from the server and from every computer. {first} is told, and can set it up again.</span>
                <div className="face-actions">
                  <button type="button" className="btn sm danger" onClick={() => void remove()}>Remove face</button>
                  <button type="button" className="btn sm" onClick={() => setConfirmRemove(false)}>Keep it</button>
                </div>
              </div>
            )}
          </>
        )}

        {!computer && <p>Scanning a face needs a computer or laptop with a camera. It is not offered on phones and tablets.</p>}

        {computer && stage === "form" && (
          <form id="face-scan-for" className="face-reg" onSubmit={(e) => { e.preventDefault(); startScan(); }}>
            <p>
              {first} must be here, in front of the camera.{" "}
              {hasFace
                ? `The new face replaces the old one at once, on every computer ${first} uses.`
                : `${first} can then sign in by face on this computer, and add others from their own Settings.`}
            </p>
            <label className="face-field">
              Your password
              <input type="password" autoComplete="current-password" autoFocus value={adminPassword} onChange={(e) => setAdminPassword(e.target.value)} />
            </label>
            <label className="face-field">
              This computer, as {first} will see it
              <input type="text" maxLength={60} value={label} onChange={(e) => setLabel(e.target.value)} />
            </label>
            <label className="face-consent">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              <span>
                {first} is here and agrees that their face is read on this computer and kept as a set of numbers on the college
                server, only to sign them in and, if they teach, to mark them in at the attendance desk. The picture is not kept. They can remove it any time from their Settings, and
                it is removed if their password is reset or their account is switched off.
              </span>
            </label>
            <p className="face-note">
              The scan takes a few seconds. {first} faces the camera in good light, then turns their head a little to one side
              and back. {first} is told that it was done, and so are the people who manage accounts.
            </p>
          </form>
        )}

        {busy && (
          <FaceScanner scan={scan} override={stage === "saving" ? { stage: "checking", line: "Saving…" } : undefined} />
        )}

        {error && <p className="face-err" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}
