import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import "./teacherApp.css";
import { useStore } from "../../store/store";
import { useSide } from "../../ui/Boot";
import { noticesApi, type Notice, type Notices } from "../ops/leaveApi";
import { MyLeavePage } from "../teacher/MyLeavePage";
import { armAudio, tick } from "./tick";
import { serverSession } from "./teacherApi";
import { initialOf } from "./day";
import { BELL, Icon, TAB_ICONS } from "./icons";
import { TodayDeck } from "./TodayDeck";
import { TeacherTimetable } from "./TeacherTimetable";
import { TeacherMessages } from "./TeacherMessages";
import { TeacherSettings } from "./TeacherSettings";
import { useLive } from "../../data/api/live";
import { ping } from "../../ui/sound";

export type Tab = keyof typeof TAB_ICONS;
const TABS: [Tab, string, string][] = [
  ["today", "Today", "Now and next"],
  ["timetable", "Timetable", "My week and all classes"],
  ["messages", "Messages", "Chat with the office"],
  ["leave", "Leave", "Ask for days off"],
  ["settings", "Settings", "Look, sound, account"],
];

type ToastMsg = { title: string; body?: string; action?: { label: string; run: () => void } };
type Ctx = {
  tab: Tab; go: (t: Tab, opts?: { decline?: string; cover?: string }) => void;
  /** Open what a notice is about: a cover opens its note in the chat, with its buttons. */
  openNotice: (n: Notice) => void;
  /** The cover a notice was opened for, until the chat or My week has shown it. */
  focusCover: string | null; clearFocus: () => void;
  narrow: boolean;
  say: (m: ToastMsg) => void;
  notices: Notices | null; reloadNotices: () => Promise<void>; setNotices: (n: Notices) => void;
  /** A cover the teacher tapped "Can't take it?" on, so Messages opens its form. */
  declineId: string | null; clearDecline: () => void;
  /** Bumped when something the office did should make screens refetch. */
  stamp: number;
};
const TeacherCtx = createContext<Ctx | null>(null);
export const useTeacher = () => {
  const c = useContext(TeacherCtx);
  if (!c) throw new Error("useTeacher outside TeacherApp");
  return c;
};

const LINK_TAB: Record<string, Tab> = { messages: "messages", myweek: "timetable", leave: "leave", myleave: "leave" };
const longDate = (d = new Date()) => d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });

/**
 * The teacher's side of Timetable Studio: one screen tall, a floating menu,
 * and the day as a deck of periods. The office side is Shell.
 */
export function TeacherApp() {
  useSide("teacher");
  const { effectiveUser, impersonating, stopImpersonating, toasts } = useStore();
  const root = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<Tab>("today");
  const [narrow, setNarrow] = useState(() => innerWidth < 760);
  const [menu, setMenu] = useState(false);
  const [declineId, setDeclineId] = useState<string | null>(null);
  const [focusCover, setFocusCover] = useState<string | null>(null);
  const [notices, setNotices] = useState<Notices | null>(null);
  const [stamp, setStamp] = useState(0);
  const [toast, setToast] = useState<ToastMsg | null>(null);
  const [toastOn, setToastOn] = useState(false);
  const toastT = useRef(0);
  const toggle = useRef<HTMLButtonElement>(null);
  const viaKey = useRef(false);

  useEffect(() => armAudio(), []);

  useLayoutEffect(() => {
    const el = root.current; if (!el) return;
    const ro = new ResizeObserver(() => setNarrow(el.clientWidth < 760));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const say = useCallback((m: ToastMsg) => {
    setToast(m); setToastOn(true);
    clearTimeout(toastT.current);
    toastT.current = window.setTimeout(() => setToastOn(false), 6500);
  }, []);

  // The store's own short notes (saved, failed …) come through the same toast.
  const lastStoreToast = useRef<string | null>(null);
  useEffect(() => {
    const t = toasts[toasts.length - 1];
    if (t && t.id !== lastStoreToast.current) { lastStoreToast.current = t.id; say({ title: t.text }); }
  }, [toasts, say]);

  const go = useCallback<Ctx["go"]>((t, opts) => {
    if (opts?.decline) setDeclineId(opts.decline);
    if (opts?.cover) setFocusCover(opts.cover);
    setTab(t); setMenu(false);
  }, []);
  const openNotice = useCallback((n: Notice) => {
    const t = n.link ? LINK_TAB[n.link] : undefined;
    if (n.kind === "cover.assigned" && n.subjectId) go("messages", { cover: n.subjectId });
    else if (t) go(t);
  }, [go]);

  // Notices from the office: fetched now and the moment a new one is written. A new unread one is announced.
  const live = serverSession() && !impersonating;
  const seen = useRef<Set<string> | null>(null);
  const reloadNotices = useCallback(async () => {
    if (!live) { setNotices(null); return; }
    try {
      const n = await noticesApi.list();
      const known = seen.current;
      const fresh = known ? n.items.filter((x) => !x.read && !known.has(x.id)) : [];
      seen.current = new Set(n.items.map((x) => x.id));
      setNotices(n);
      if (fresh.length) {
        const f = fresh[0];
        ping();
        setStamp((s) => s + 1);
        say({ title: f.title, body: f.body, action: f.link && LINK_TAB[f.link]
          ? { label: "Open", run: () => openNotice(f) } : undefined });
      }
    } catch { /* the next poll tries again */ }
  }, [live, say, openNotice]);
  useEffect(() => { void reloadNotices(); }, [live, reloadNotices]);
  useLive(["notifications"], () => { if (live) void reloadNotices(); });

  const openMenu = (open: boolean, key = false) => {
    setMenu(open); viaKey.current = key;
    if (open) tick(false);
  };
  useEffect(() => {
    if (!menu) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setMenu(false); toggle.current?.focus(); } };
    document.addEventListener("keydown", esc);
    if (viaKey.current) {
      const t = setTimeout(() => root.current?.querySelector<HTMLElement>(".menu [aria-current]")?.focus({ preventScroll: true }), 110);
      return () => { clearTimeout(t); document.removeEventListener("keydown", esc); };
    }
    return () => document.removeEventListener("keydown", esc);
  }, [menu]);

  if (!effectiveUser) return null;
  const unread = notices?.unread ?? 0;
  const name = effectiveUser.name;
  const ctx: Ctx = {
    tab, go, narrow, say, notices, reloadNotices, setNotices,
    declineId, clearDecline: () => setDeclineId(null), stamp,
    openNotice, focusCover, clearFocus: () => setFocusCover(null),
  };

  return (
    <TeacherCtx.Provider value={ctx}>
      <div ref={root} className={`tapp${narrow ? " narrow" : ""}${menu ? " menu-open" : ""}`}>
        {impersonating ? (
          <div className="viewing" role="status">
            Viewing as {impersonating.name}
            <button className="tb sm" onClick={stopImpersonating}>Back to my account</button>
          </div>
        ) : null}
        <header className="ttop">
          <span className="mark">Timetable Studio</span>
          <span className="when">{longDate()}</span>
          <span className="grow" />
          <div className="twho"><div>{name}<small>Teacher · Computer Science</small></div><span className="tavatar">{initialOf(name)}</span></div>
        </header>
        <main className="tscreen" id="tscreen">
          <span className="tbar" key={`bar-${tab}`} aria-hidden="true" />
          <div className="enter" key={tab}>
            {tab === "today" && <TodayDeck />}
            {tab === "timetable" && <TeacherTimetable />}
            {tab === "messages" && <TeacherMessages />}
            {tab === "leave" && <div className="tpage tleave"><div className="tpage-in"><MyLeavePage /></div></div>}
            {tab === "settings" && <TeacherSettings />}
          </div>
        </main>
        <div className={`ttoast${toastOn ? " show" : ""}`} role="status" aria-live="polite">
          {toast && <>
            <span className="ti"><Icon d={BELL} /></span>
            <div><b>{toast.title}</b>{toast.body && <p>{toast.body}</p>}</div>
            {toast.action && <button className="ta" onClick={() => { setToastOn(false); toast.action!.run(); }}>{toast.action.label}</button>}
          </>}
        </div>
        <div className="tscrim" onClick={() => setMenu(false)} />
        <nav className="drop" aria-label="Main">
         <div className="sheet">
          <div className="menu" id="tmenu">
            <div className="mhead" style={{ "--o": TABS.length } as CSSProperties}><span>{name}</span><span>Computer Science</span></div>
            {TABS.map(([k, label, sub], i) => (
              <button key={k} style={{ "--o": TABS.length - 1 - i } as CSSProperties} aria-current={tab === k ? "page" : undefined} tabIndex={menu ? 0 : -1} onClick={() => go(k)}>
                <span className="ic"><Icon d={TAB_ICONS[k]} /></span>
                <span><span className="lb">{label}</span><small>{sub}</small></span>
                {k === "messages" && unread > 0 && <span className="cnt">{unread}</span>}
              </button>
            ))}
          </div>
          <button ref={toggle} className="toggle" aria-expanded={menu} aria-controls="tmenu"
            aria-label={menu ? "Close menu" : "Open menu"} onClick={(e) => openMenu(!menu, e.detail === 0)}>
            <svg width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M11 4v14M4 11h14" /></svg>
          </button>
          <span className="badge" hidden={!unread}>{unread}</span>
         </div>
        </nav>
      </div>
    </TeacherCtx.Provider>
  );
}
