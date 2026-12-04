import { useCallback, useEffect, useState } from "react";
import { Modal } from "../../ui/Modal";
import { QrCode } from "../../ui/QrCode";
import type { IssuedCard, QrStatus } from "../../data/domains/auth/authPort";
import { printPage } from "../../native/files";

/** Where a card comes from: a staff member's, a student's, or the signed-in person's own. */
export type CardSource = {
  status(): Promise<QrStatus>;
  view(): Promise<IssuedCard | null>;
  issue(): Promise<IssuedCard>;
  revoke?(): Promise<void>;
};

type Phase = "loading" | "error" | "ready";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const sorry = (e: unknown) => (e instanceof Error ? e.message : "That did not work");

/**
 * One person's sign-in card. It opens on the facts (made on, last used), and the
 * card itself comes up on a tap, so a screen shared in a meeting never shows a
 * working sign-in by surprise. A card that was already made is shown again as it
 * was, so a lost printout never needs a new one; only a card made before cards
 * could be shown again has to be made once more. A failed lookup says so and
 * offers to try again: it never looks like "no card", because that would invite
 * a new one and end the card the person is carrying.
 */
export function QrCardModal({ title, subtitle, name, line, source, onClose, onChanged }: {
  title: string;
  subtitle?: string;
  /** Printed on the card. */
  name: string;
  /** Under the name on the card: the role, or the roll number and class. */
  line: string;
  source: CardSource;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [status, setStatus] = useState<QrStatus | null>(null);
  const [card, setCard] = useState<IssuedCard | null>(null);
  const [asking, setAsking] = useState<"new" | "revoke" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setPhase("loading"); setError(null);
    try { setStatus(await source.status()); setPhase("ready"); }
    catch (e) { setError(sorry(e)); setPhase("error"); }
  }, [source]);
  useEffect(() => { void load(); }, [load]);

  const act = async (work: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await work(); } catch (e) { setError(sorry(e)); } finally { setBusy(false); }
  };

  const show = () => act(async () => {
    const c = await source.view();
    if (!c) throw new Error("There is no card to show. Make a new one.");
    setCard(c);
  });
  const make = () => act(async () => {
    setCard(await source.issue());
    setAsking(null);
    setStatus(await source.status());
    onChanged?.();
  });
  const revoke = () => act(async () => {
    await source.revoke?.();
    setCard(null); setAsking(null);
    setStatus(await source.status());
    onChanged?.();
  });

  const has = !!status?.hasCredential;
  const legacy = has && !status?.canShow && !card;

  // The one main action for whatever the person is looking at.
  let primary: React.ReactNode = null;
  if (phase === "error") primary = <button type="button" className="btn primary" onClick={() => void load()}>Try again</button>;
  else if (phase === "ready" && card) primary = <button type="button" className="btn primary" onClick={() => void printPage()}>Print card</button>;
  else if (phase === "ready" && !has) primary = <button type="button" className="btn primary" disabled={busy} onClick={() => void make()}>Make a QR card</button>;
  else if (phase === "ready" && legacy) primary = <button type="button" className="btn primary" disabled={busy} onClick={() => void make()}>Make a new card</button>;
  else if (phase === "ready") primary = <button type="button" className="btn primary" disabled={busy} onClick={() => void show()}>Show card</button>;

  return (
    <Modal
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn ghost" onClick={onClose}>Close</button>
          {primary}
        </>
      )}
    >
      <div className="card-modal">
        {phase === "loading" && <p className="muted" role="status">Looking up the card…</p>}
        {phase === "error" && <div className="note bad" role="alert">Could not check the card: {error}. Nothing was changed.</div>}

        {phase === "ready" && (
          <dl className="card-facts">
            <div><dt>Card</dt><dd>{has ? "Issued" : "None yet"}</dd></div>
            <div><dt>Made on</dt><dd>{status?.issuedAt ? day(status.issuedAt) : "—"}</dd></div>
            <div><dt>Last used</dt><dd>{status?.lastUsedAt ? day(status.lastUsedAt) : "Never"}</dd></div>
          </dl>
        )}

        {legacy && (
          <p className="ctl-hint">
            This card was made before cards could be shown again, so it cannot be shown. Make a new one once;
            after that it can always be shown. The old card stops working.
          </p>
        )}

        {card && (
          <figure className="id-card qr-card-printable">
            <figcaption className="id-card-college">Demo College</figcaption>
            <QrCode payload={card.payload} fluid title={`Sign-in card for ${name}`} />
            <p className="id-card-name">{name}</p>
            <p className="id-card-line">{line}</p>
            {card.cardCode && (
              <p className="id-card-code">No camera? Type this code <span className="mono">{card.cardCode}</span></p>
            )}
          </figure>
        )}

        {phase === "ready" && has && (
          <div className="card-more">
            {asking === null && (
              <>
                {!legacy && <button type="button" className="btn sm ghost" disabled={busy} onClick={() => setAsking("new")}>Make a new one</button>}
                {source.revoke && <button type="button" className="btn sm ghost danger" disabled={busy} onClick={() => setAsking("revoke")}>Revoke</button>}
              </>
            )}
            {asking === "new" && (
              <div className="note warn" role="group" aria-label="Make a new card">
                <p>The card they have now stops working straight away.</p>
                <div className="card-ask">
                  <button type="button" className="btn sm danger" disabled={busy} onClick={() => void make()}>Make new card</button>
                  <button type="button" className="btn sm ghost" onClick={() => setAsking(null)}>Keep the old one</button>
                </div>
              </div>
            )}
            {asking === "revoke" && (
              <div className="note bad" role="group" aria-label="Revoke the card">
                <p>The card stops working and no new one is made. Use this for a card that is lost.</p>
                <div className="card-ask">
                  <button type="button" className="btn sm danger" disabled={busy} onClick={() => void revoke()}>Revoke card</button>
                  <button type="button" className="btn sm ghost" onClick={() => setAsking(null)}>Cancel</button>
                </div>
              </div>
            )}
          </div>
        )}

        {phase === "ready" && error && <div className="note bad" role="alert">{error}</div>}
      </div>
    </Modal>
  );
}
