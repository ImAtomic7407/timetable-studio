import { useRef, useState, type ReactNode } from "react";
import { Modal } from "../../ui/Modal";
import { rootFolder, savedLine, uniqueNames, type CardFile } from "./cardFiles";
import { cardFonts, drawCard } from "./drawCard";
import { canPickFolder, folderSink, pickFolder, saveAll, zipSink, type CardSink } from "./saveCards";

/** Someone whose card could not be saved, and why, in plain words. */
export type Skipped = { who: string; why: string };
/** Finds the cards to save, saying how far it got ("Finding students… 200"). */
export type Gather = (step: (text: string) => void) => Promise<{ files: CardFile[]; skipped: Skipped[] }>;

type Phase =
  | { at: "ready" }
  | { at: "working"; text: string; saved: number; total: number }
  | { at: "done"; saved: number; where: string | null; skipped: Skipped[]; stopped: boolean }
  | { at: "error"; text: string };

const sorry = (e: unknown) => (e instanceof Error ? e.message : "That did not work");

/**
 * Saves one picture per person, ready to print, into a folder the person
 * picks (one folder per class), or as a .zip where the browser cannot write
 * into folders. Nothing new is made: the cards are the ones that already
 * work, fetched the same way as when one is shown on screen.
 */
export function SaveCardsModal({ title, children, gather, onClose }: {
  title: string;
  /** What will be saved and where: the words above the buttons. */
  children: ReactNode;
  gather: Gather;
  onClose: () => void;
}) {
  const [phase, setPhase] = useState<Phase>({ at: "ready" });
  const stop = useRef(false);
  const folderOk = canPickFolder();

  const run = async (asZip: boolean) => {
    stop.current = false;
    // The folder window first: browsers open it only straight after the tap.
    const root = rootFolder(new Date());
    let sink: CardSink;
    if (asZip) sink = zipSink(root);
    else {
      let picked;
      try { picked = await pickFolder(); } catch (e) { setPhase({ at: "error", text: sorry(e) }); return; }
      if (!picked) return;
      sink = folderSink(picked, root);
    }

    setPhase({ at: "working", text: "Getting ready…", saved: 0, total: 0 });
    try {
      const { files, skipped } = await gather((text) => setPhase({ at: "working", text, saved: 0, total: 0 }));
      const list = uniqueNames(files);
      const fonts = await cardFonts();
      const saved = await saveAll(
        list, sink, (f) => drawCard(f.face, fonts),
        (n, total) => setPhase({ at: "working", text: `Saving cards… ${n} of ${total}`, saved: n, total }),
        () => stop.current,
      );
      const stopped = saved < list.length;
      // A stopped .zip is never downloaded half-full; a folder keeps what was written.
      const where = saved === 0 || (stopped && asZip) ? null : await sink.finish();
      setPhase({ at: "done", saved: stopped && asZip ? 0 : saved, where, skipped, stopped });
    } catch (e) {
      setPhase({ at: "error", text: sorry(e) });
    }
  };

  const working = phase.at === "working";
  const footer = working
    ? <button type="button" className="btn ghost" onClick={() => { stop.current = true; }}>Stop</button>
    : phase.at === "done"
      ? <button type="button" className="btn primary" onClick={onClose}>Done</button>
      : <Choices folderOk={folderOk} onSave={(asZip) => void run(asZip)} onClose={onClose} />;

  return (
    <Modal title={title} onClose={working ? () => undefined : onClose} sticky={working} footer={footer}>
      {(phase.at === "ready" || phase.at === "error") && <Intro folderOk={folderOk}>{children}</Intro>}
      {phase.at === "error" && <div className="note bad" role="alert">{phase.text}. Cards already saved stay where they are.</div>}

      {working && (
        <div className="cards-progress" role="status">
          <p>{phase.text}</p>
          <progress max={phase.total || undefined} value={phase.total ? phase.saved : undefined} aria-label="Cards saved" />
        </div>
      )}

      {phase.at === "done" && <Outcome {...phase} />}
    </Modal>
  );
}

export function Intro({ folderOk, children }: { folderOk: boolean; children: ReactNode }) {
  return (
    <div className="cards-intro">
      {children}
      {!folderOk && <p className="ctl-hint">This browser cannot save into a folder, so the cards come as one .zip in your downloads. Chrome or Edge on a computer can save straight into a folder.</p>}
    </div>
  );
}

/** A folder where the browser can write into one (a .zip is still offered), otherwise the .zip. */
export function Choices({ folderOk, onSave, onClose }: { folderOk: boolean; onSave: (asZip: boolean) => void; onClose: () => void }) {
  return (
    <>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      {folderOk && <button type="button" className="btn ghost" onClick={() => onSave(true)}>Download a .zip</button>}
      <button type="button" className="btn primary" onClick={() => onSave(!folderOk)}>
        {folderOk ? "Choose a folder" : "Download a .zip"}
      </button>
    </>
  );
}

export function Outcome({ saved, where, skipped, stopped }: { saved: number; where: string | null; skipped: Skipped[]; stopped: boolean }) {
  return (
    <div className="cards-done" role="status">
      <p className={!stopped && saved > 0 && skipped.length === 0 ? "cards-done-head ok" : "cards-done-head"}>{stopped && saved === 0 ? "Stopped. Nothing was saved." : stopped ? `Stopped. ${savedLine(saved, 0)}` : savedLine(saved, skipped.length)}</p>
      {where && <p className="cards-where">{where}</p>}
      {skipped.length > 0 && (
        <>
          <p className="ctl-hint">Not saved:</p>
          <ul className="cards-skipped">
            {skipped.map((s, i) => <li key={i}><b>{s.who}</b> <span>{s.why}</span></li>)}
          </ul>
        </>
      )}
    </div>
  );
}
