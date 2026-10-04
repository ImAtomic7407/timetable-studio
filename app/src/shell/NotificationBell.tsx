import { useCallback, useEffect, useRef, useState } from "react";
import { useStore, type Route } from "../store/store";
import { isBackendDomain } from "../data/domains/registry";
import { Icon } from "../ui/Icon";
import { ago, noticesApi, type Notices } from "../features/ops/leaveApi";
import { useLive } from "../data/api/live";
import { ping } from "../ui/sound";


/** The bell in the top bar: what is waiting for you, and answers to what you asked. */
export function NotificationBell() {
  if (!isBackendDomain("auth")) return null;
  return <Bell />;
}

function Bell() {
  const { setRoute } = useStore();
  const [data, setData] = useState<Notices | null>(null);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  const lastUnread = useRef<number | null>(null);
  const refresh = useCallback(async () => {
    try {
      const n = await noticesApi.list();
      // A ping when something new arrives, not on the first look.
      if (lastUnread.current !== null && n.unread > lastUnread.current) ping();
      lastUnread.current = n.unread;
      setData(n);
    } catch {
      /* the bell stays quiet if the server is away */
    }
  }, []);

  // A new notice rings the bell the moment it is written.
  useLive(["notifications"], () => void refresh());

  useEffect(() => {
    void refresh();
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);

  useEffect(() => {
    if (!open) return;
    void refresh();
    const onDown = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open, refresh]);

  const unread = data?.unread ?? 0;

  return (
    <div className="bell" ref={box}>
      <button className="icon-btn bell-btn" aria-label={unread ? `${unread} new notifications` : "Notifications"}
              aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon name="bell" size={16} />
        {unread > 0 && <span className="bell-badge">{unread > 9 ? "9+" : unread}</span>}
      </button>
      {open && (
        <div className="bell-pop" role="dialog" aria-label="Notifications">
          <header>
            <b>Notifications</b>
            {unread > 0 && (
              <button className="bell-all" onClick={async () => setData(await noticesApi.readAll())}>Mark all read</button>
            )}
          </header>
          {!data?.items.length ? (
            <p className="bell-empty">Nothing yet. Leave requests and answers show up here.</p>
          ) : (
            <ul>
              {data.items.map((n) => (
                <li key={n.id}>
                  <button className={n.read ? "" : "unread"} onClick={async () => {
                    setOpen(false);
                    if (n.link) setRoute(n.link as Route);
                    if (!n.read) setData(await noticesApi.read(n.id));
                  }}>
                    <span className="bell-title">{n.title}</span>
                    {n.body && <span className="bell-body">{n.body}</span>}
                    <span className="bell-when">{ago(n.createdAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
