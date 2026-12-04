import { Activity, createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type UIEvent } from "react";
import "./teacherApp.css";
import { useStore } from "../../store/store";
import { useSide } from "../../ui/Boot";
import { noticesApi, type Notice, type Notices } from "../ops/leaveApi";
import { MyLeavePage } from "../teacher/MyLeavePage";
import { armAudio, tick } from "./tick";
import { serverSession } from "./teacherApi";
import { BELL, Icon, TAB_ICONS } from "./icons";
import { TodayDeck } from "./TodayDeck";
import { TeacherTimetable } from "./TeacherTimetable";
import { TeacherMessages } from "./TeacherMessages";
import { OfficeNoticeSheet } from "./OfficeNoticeSheet";
import { opensNotice } from "./officeNotices";
import { TeacherDoubts } from "./TeacherDoubts";
import { doubtsApi, showsDoubts, unreadTotal } from "./doubts";
import { TeacherSettings } from "./TeacherSettings";
import { TeacherMaterial } from "./TeacherMaterial";
import { TeacherHomework } from "./TeacherHomework";
import { TeacherAttendance } from "./TeacherAttendance";
import type { MeetingRef } from "./classAttendance";
import { useLive } from "../../data/api/live";
import { ping } from "../../ui/sound";
import { useBackClose, useBackHome, usePackUpdates } from "../../native";
import { useScrollMemory } from "../../ui/scrollMemory";
import { recent, usePlaces } from "../../ui/places";
import { AppTop } from "../../ui/AppTop";

export type Tab = keyof typeof TAB_ICONS;
const TABS: [Tab, string][] = [
  ["today", "Today"],
  ["timetable", "Timetable"],
  ["attendance", "Attendance"],
  ["messages", "Messages"],
  ["doubts", "Doubts"],
  ["leave", "Leave"],
  ["material", "Material"],
  ["homework", "Homework"],
  ["settings", "Settings"],
];

type ToastMsg = { title: string; body?: string; action?: { label: string; run: () => void } };
type Ctx = {
  tab: Tab; go: (t: Tab, opts?: { decline?: string; cover?: string; attend?: MeetingRef }) => void;
  /** The class a Today card asked to take attendance for, until the Attendance tab has opened it. */
  attendFor: MeetingRef | null; clearAttend: () => void;
  /** Open what a notice is about: a cover opens its note in the chat, with its buttons; an office notice opens in a sheet. */
  openNotice: (n: Notice) => void;
  /** Open one office notice sent to this teacher by name. */
  openOfficeNotice: (id: string) => void;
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

/** How many tabs are kept as they were left (a half-typed message, a scrolled register) while another is open. */
const KEEP_TABS = 5;
const TAB_PAGES: Record<Tab, () => ReactNode> = {
  today: () => <TodayDeck />, timetable: () => <TeacherTimetable />, attendance: () => <TeacherAttendance />,
  messages: () => <TeacherMessages />, doubts: () => <TeacherDoubts />,
  leave: () => <div className="tpage tleave"><div className="tpage-in"><MyLeavePage /></div></div>,
  material: () => <TeacherMaterial />, homework: () => <TeacherHomework />, settings: () => <TeacherSettings />,
};
const LINK_TAB: Record<string, Tab> = { messages: "messages", myweek: "timetable", leave: "leave", myleave: "leave" };

/**
 * The teacher's side of Timetable Studio: one screen tall, a floating menu,
 * and the day as a deck of periods. The office side is Shell.
 */
export function TeacherApp() {
  useSide("teacher");
  const { effectiveUser, impersonating, stopImpersonating, toasts, serverKeys } = useStore();
  const root = useRef<HTMLDivElement>(null);
  // The tab is a place on the trail: back returns to the tab before, and again.
  const { place: tab, go: setTab } = usePlaces<Tab>("teacher", "today");
  const [alive, setAlive] = useState<Tab[]>(["today"]);
  useEffect(() => setAlive((a) => recent(a, tab, KEEP_TABS)), [tab]);
  const [narrow, setNarrow] = useState(() => innerWidth < 760);
  const [menu, setMenu] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [declineId, setDeclineId] = useState<string | null>(null);
  const [focusCover, setFocusCover] = useState<string | null>(null);
  const [attendFor, setAttendFor] = useState<MeetingRef | null>(null);
  const [notices, setNotices] = useState<Notices | null>(null);
  const [stamp, setStamp] = useState(0);
  const [toast, setToast] = useState<ToastMsg | null>(null);
  const [toastOn, setToastOn] = useState(false);
  const toastT = useRef(0);
  const toggle = useRef<HTMLButtonElement>(null);
  const viaKey = useRef(false);

  const clearAttend = useCallback(() => setAttendFor(null), []);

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
    if (opts?.attend) setAttendFor(opts.attend);
    setTab(t); setMenu(false);
  }, [setTab]);
  const [officeNotice, setOfficeNotice] = useState<string | null>(null);
  const openNotice = useCallback((n: Notice) => {
    const t = n.link ? LINK_TAB[n.link] : undefined;
    if (n.kind === "cover.assigned" && n.subjectId) go("messages", { cover: n.subjectId });
    else if (opensNotice(n)) setOfficeNotice(n.subjectId!);
    else if (t) go(t);
  }, [go]);

  // Notices from the office: fetched now and the moment a new one is written. A new unread one is announced.
  const live = serverSession() && !impersonating;
  usePackUpdates(live);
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
        say({ title: f.title, body: f.body, action: (f.link && LINK_TAB[f.link]) || opensNotice(f)
          ? { label: "Open", run: () => openNotice(f) } : undefined });
      }
    } catch { /* the next poll tries again */ }
  }, [live, say, openNotice]);
  useEffect(() => { void reloadNotices(); }, [live, reloadNotices]);
  useLive(["notifications"], () => { if (live) void reloadNotices(); });

  // The Doubts tab count comes from the inbox the tab itself reads; no separate route.
  const [doubtsUnread, setDoubtsUnread] = useState(0);
  const doubtsOn = showsDoubts(serverKeys, !!impersonating);
  const reloadDoubts = useCallback(async () => {
    if (!live || !doubtsOn) return;
    try { setDoubtsUnread(unreadTotal(await doubtsApi.list())); } catch { /* the next change tries again */ }
  }, [live, doubtsOn]);
  useEffect(() => { void reloadDoubts(); }, [reloadDoubts, tab]);
  useLive(["doubts"], () => { void reloadDoubts(); });

  const scroll = useScrollMemory(tab);
  // The floating menu button stays in its corner while scrolling (the owner asked for it never to hide).
  const onScroll = (e: UIEvent<HTMLElement>) => {
    scroll.onScrollCapture(e);
    const t = e.target;
    if (!(t instanceof HTMLElement)) return;
    // The college name tucks to "DMU" once the page itself (not a sideways deck) has scrolled.
    if (t.id === "tscreen") { const y = t.scrollTop; setScrolled((was) => (was ? y > 8 : y > 32)); }
  };
  useBackClose(menu, () => setMenu(false));
  useBackHome(tab === "today", () => setTab("today"));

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
  const tabs = TABS.filter(([k]) => k !== "doubts" || showsDoubts(serverKeys, !!impersonating));
  const unread = notices?.unread ?? 0;
  const name = effectiveUser.name;
  const ctx: Ctx = {
    tab, go, narrow, say, notices, reloadNotices, setNotices,
    declineId, clearDecline: () => setDeclineId(null), stamp,
    openNotice, openOfficeNotice: setOfficeNotice, focusCover, clearFocus: () => setFocusCover(null),
    attendFor, clearAttend,
  };

  return (
    <TeacherCtx.Provider value={ctx}>
      <div ref={root} data-ui-app="teacher" data-ui-place={tab} className={`tapp${narrow ? " narrow" : ""}${menu ? " menu-open" : ""}${tab === "messages" ? " menu-lift" : ""}`}>
        {impersonating ? (
          <div className="viewing" role="status">
            Viewing as {impersonating.name}
            <button className="tb sm" onClick={stopImpersonating}>Back to my account</button>
          </div>
        ) : null}
        <div className="ttophost">
        <AppTop name={name} role="Teacher" tucked={scrolled} locked={!!impersonating} />
        </div>
        <main className="tscreen" id="tscreen" ref={scroll.box} onScrollCapture={onScroll}>
          <span className="tbar" key={`bar-${tab}`} aria-hidden="true" />
          {(alive.includes(tab) ? alive : [tab, ...alive]).filter((k) => tabs.some(([t]) => t === k)).map((k) => (
            <Activity key={k} mode={k === tab ? "visible" : "hidden"}>
              <div className="enter" data-ui-place={k}>{TAB_PAGES[k]()}</div>
            </Activity>
          ))}
        </main>
        <div className={`ttoast${toastOn ? " show" : ""}`} role="status" aria-live="polite">
          {toast && <>
            <span className="ti"><Icon d={BELL} /></span>
            <div><b>{toast.title}</b>{toast.body && <p>{toast.body}</p>}</div>
            {toast.action && <button className="ta" onClick={() => { setToastOn(false); toast.action!.run(); }}>{toast.action.label}</button>}
          </>}
        </div>
        {/* One menu at every width: the floating button, always in the same corner. */}
        <div className="tscrim" onClick={() => setMenu(false)} />
        <nav className="drop" aria-label="Main">
         <div className="sheet">
          <div className="menu" id="tmenu">
            <div className="mhead" style={{ "--o": tabs.length } as CSSProperties}><span>{name}</span><span>Computer Science</span></div>
            {tabs.map(([k, label], i) => (
              <button key={k} style={{ "--o": tabs.length - 1 - i } as CSSProperties} aria-current={tab === k ? "page" : undefined} tabIndex={menu ? 0 : -1} onClick={() => go(k)}>
                <span className="ic"><Icon d={TAB_ICONS[k]} /></span>
                <span className="lb">{label}</span>
                {k === "messages" && unread > 0 && <span className="cnt">{unread}</span>}
                {k === "doubts" && doubtsUnread > 0 && <span className="cnt">{doubtsUnread}<span className="sr-only"> unread</span></span>}
              </button>
            ))}
          </div>
          <button ref={toggle} className="toggle" aria-expanded={menu} aria-controls="tmenu"
            aria-label={menu ? "Close menu" : "Open menu"} onClick={(e) => openMenu(!menu, e.detail === 0)}>
            <svg width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path className="l1" d="M4 6h14" /><path className="l2" d="M4 11h14" /><path className="l3" d="M4 16h14" /></svg>
          </button>
          <span className="badge" hidden={!(unread + doubtsUnread)}>{unread + doubtsUnread}</span>
         </div>
        </nav>
      </div>
      {officeNotice && <OfficeNoticeSheet id={officeNotice} onClose={() => setOfficeNotice(null)} />}
    </TeacherCtx.Provider>
  );
}
