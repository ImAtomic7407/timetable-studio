import { useEffect, useState } from "react";
import { Modal } from "../../ui/Modal";
import { officeNoticesApi, type OfficeNotice } from "./officeNotices";

const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
const posted = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });

/** The notice itself: who sent it, when, the whole text and its last day. */
export function NoticeBody({ notice: n }: { notice: OfficeNotice }) {
  return (
    <div className="onote">
      <p className="onote-by">From {n.authorName} · <time dateTime={n.createdAt}>{posted(n.createdAt)}</time></p>
      {n.body && <p className="onote-text" data-ui-skip>{n.body}</p>}
      {n.until && <p className="onote-until">Up until {day(n.until)}</p>}
    </div>
  );
}

/** One notice opened from its notification or from the list in Messages. */
export function OfficeNoticeSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const [n, setN] = useState<OfficeNotice | null>(null);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    let on = true;
    officeNoticesApi.one(id).then((x) => { if (on) setN(x); }, () => { if (on) setGone(true); });
    return () => { on = false; };
  }, [id]);
  return (
    <Modal title={n?.title ?? (gone ? "Notice not found" : "Notice")} onClose={onClose}
      footer={<button type="button" className="btn primary" onClick={onClose}>Close</button>}>
      {n ? <NoticeBody notice={n} /> : gone ? <p>The office may have taken it down.</p> : <p className="muted" role="status">Opening…</p>}
    </Modal>
  );
}

/** Notices the office sent to this teacher by name that are still up, above the chat in Messages. */
export function ForYou({ notices, onOpen }: { notices: OfficeNotice[]; onOpen: (id: string) => void }) {
  if (!notices.length) return null;
  return (
    <section className="foryou" aria-labelledby="foryou-h">
      <h2 id="foryou-h">Notices for you</h2>
      <ul>
        {notices.map((n) => (
          <li key={n.id}>
            <button type="button" onClick={() => onOpen(n.id)}>
              <b data-ui-skip>{n.title}</b>
              <span>{n.authorName} · {posted(n.createdAt)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
