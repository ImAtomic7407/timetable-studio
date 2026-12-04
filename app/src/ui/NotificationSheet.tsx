import { useCallback, useEffect, useRef, useState } from "react";
import { ago, type Notice, type Notices } from "../features/ops/leaveApi";
import { Icon, S_ICONS } from "../features/studentApp/parts";
import { useLive } from "../data/api/live";
import { useBackClose } from "../native/back";
import { ping } from "./sound";
import "./notificationSheet.css";

/** Where the bell reads from: the student's own sign-in, or the short one of "View as". */
export type BellSource = {
  list: () => Promise<Notices>;
  read: (id: string) => Promise<Notices>;
  readAll: () => Promise<Notices>;
};

/** The list inside the bell; plain so it can be checked without a browser. */
export function NotificationList({ items, onOpen }: { items: Notice[]; onOpen: (n: Notice) => void }) {
  if (!items.length) return <p className="nsh-empty">Nothing yet. New homework, notices and material show up here.</p>;
  return (
    <ul className="nsh-list">
      {items.map((n) => (
        <li key={n.id}>
          <button type="button" className={`nsh-item${n.read ? "" : " unread"}`} onClick={() => onOpen(n)}>
            <span className="nsh-title">{n.title}</span>
            {n.body && <span className="nsh-body">{n.body}</span>}
            <span className="nsh-when">{ago(n.createdAt)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * The bell in the app's top bar. `readOnly` is "View as": the list shows, nothing is marked read.
 * `onOpen` takes the person to where the notification points.
 */
export function NotificationBell({ source, readOnly = false, onOpen }: {
  source: BellSource;
  readOnly?: boolean;
  onOpen: (n: Notice) => void;
}) {
  const [data, setData] = useState<Notices | null>(null);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const lastUnread = useRef<number | null>(null);

  const refresh = useCallback(async () => {
    try {
      const n = await source.list();
      if (!readOnly && lastUnread.current !== null && n.unread > lastUnread.current) ping();
      lastUnread.current = n.unread;
      setData(n);
    } catch { /* the bell stays quiet when it gets no answer */ }
  }, [source, readOnly]);

  useEffect(() => { void refresh(); }, [refresh]);
  useLive(["notifications"], () => void refresh());
  useBackClose(open, () => setOpen(false));
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);

  const unread = data?.unread ?? 0;
  const pick = async (n: Notice) => {
    setOpen(false);
    onOpen(n);
    if (!n.read && !readOnly) {
      try { setData(await source.read(n.id)); } catch { /* stays unread; the next look tries again */ }
    }
  };

  return (
    <div className="nsh" ref={box}>
      <button type="button" className="s-icon-btn nsh-btn" aria-expanded={open} aria-haspopup="dialog"
        aria-label={unread ? `${unread} new notifications` : "Notifications"} onClick={() => setOpen((o) => !o)}>
        <Icon d={S_ICONS.bell} />
        {unread > 0 && <span className="nsh-badge" aria-hidden="true">{unread > 9 ? "9+" : unread}</span>}
      </button>
      {open && (
        <div className="nsh-pop" role="dialog" aria-label="Notifications">
          <header className="nsh-head">
            <b>Notifications</b>
            {unread > 0 && !readOnly && (
              <button type="button" className="nsh-all" onClick={async () => {
                try { setData(await source.readAll()); } catch { /* the next look tries again */ }
              }}>Mark all read</button>
            )}
          </header>
          <NotificationList items={data?.items ?? []} onOpen={(n) => void pick(n)} />
        </div>
      )}
    </div>
  );
}
