import { Activity, useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type UIEvent } from "react";
import { NotificationBell, type BellSource } from "../../ui/NotificationSheet";
import { placeFor } from "../../ui/notifyLinks";
import "./studentApp.css";
import { useStore } from "../../store/store";
import { useLive } from "../../data/api/live";
import { SessionExpiredError } from "../../data/api/apiClient";
import { ownApi, type DoubtList, type FieldRequest, type StudentApi, type StudentHome } from "./studentApi";
import { clock, isoDay, openingTab, type STab } from "./portal";
import { unreadDoubts } from "./doubts";
import { Icon, S_ICONS } from "./parts";
import { AppTop } from "../../ui/AppTop";
import { StudentHomePage, StudentNow } from "./StudentToday";
import { StudentNotices } from "./StudentNotices";
import { StudentDoubts, DoubtsPrivate } from "./StudentDoubts";
import { StudentSettings } from "./StudentSettings";
import { MustAnswer } from "./MustAnswer";
import { mustAnswerQueue } from "./requests";
import { StudentWeek } from "./StudentWeek";
import { StudentAttendance } from "./StudentAttendance";
import { StudentHomework } from "./StudentHomework";
import { StudentMaterial } from "./StudentMaterial";
import { FileProblem, StudentFilesProvider } from "./studentFiles";
import { StudentBar, StudentMore } from "./StudentBar";
import { barKeyOf, moreCount, slotTab, type BarTap } from "./bar";
import { useScrollMemory } from "../../ui/scrollMemory";
import { recent, usePlaces } from "../../ui/places";
import { paintFirst, useBackHome, usePackUpdates } from "../../native";

export type { STab };
const TABS: [STab, string, keyof typeof S_ICONS][] = [
  ["now", "Now", "now"],
  ["home", "Home", "today"],
  ["week", "Timetable", "week"],
  ["attendance", "Attendance", "attendance"],
  ["homework", "Homework", "homework"],
  ["material", "Material", "material"],
  ["notices", "Notices", "notice"],
  ["doubts", "Doubts", "doubts"],
  ["settings", "Settings", "settings"],
];
/** Pages that change when a teacher or the office writes something. */
const TOPICS = ["class-board", "class-attendance", "cover", "timetables", "field-requests"] as const;

type Viewing = { name: string; onClose: () => void };

/**
 * The student's side: their day, week, attendance, homework, notices and study
 * material, all from one read of /api/student/home. Staff see the same screen
 * through "View as" (`viewing`), with the student's short sign-in in `api`.
 */
/** How many tabs stay as they were left (a typed doubt, a scrolled list) while another is open. */
const KEEP_TABS = 5;

export function StudentApp({ api = ownApi, viewing, onBirthDateGiven }: { api?: StudentApi; viewing?: Viewing; onBirthDateGiven?: (date: string) => void }) {
  const { signOut } = useStore();
  const [home, setHome] = useState<StudentHome | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [fileErr, setFileErr] = useState<string | null>(null);
  // Chosen once, when the first read arrives; a tap on a tab wins from then on.
  // The tab is a place on the trail, so back returns to the tab before (and, viewing as, leaves at the start).
  const { place: tab, go: setTab } = usePlaces<STab | null>("student", null, Object.is, viewing?.onClose);
  const [alive, setAlive] = useState<STab[]>([]);
  useEffect(() => { if (tab) setAlive((a) => recent(a, tab, KEEP_TABS)); }, [tab]);
  const [doubts, setDoubts] = useState<DoubtList | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [stamp, setStamp] = useState(0);
  const [at, setAt] = useState(() => new Date());
  const [scrolled, setScrolled] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  // A phone gets the five-place bar; wider screens keep the full rail.
  const [wide, setWide] = useState(() => matchMedia("(min-width: 900px)").matches);
  useEffect(() => {
    const q = matchMedia("(min-width: 900px)");
    const on = () => setWide(q.matches);
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  const busy = useRef(false);
  // Questions the office needs answered first. Staff viewing as a student never see or answer them.
  const [must, setMust] = useState<FieldRequest[] | null>(viewing ? [] : null);
  const loadMust = useCallback(async () => {
    if (viewing) return;
    try { setMust(mustAnswerQueue((await api.requests()).requests)); }
    catch (e) {
      if (e instanceof SessionExpiredError) { signOut(); return; }
      setMust([]); // the pages still load; the server keeps what must be answered
    }
  }, [api, viewing, signOut]);
  useEffect(() => { void loadMust(); }, [loadMust]);
  useLive(["field-requests"], () => { void loadMust(); });

  // The header tucks in once the page moves down (and back near the top). Two lines, not one,
  // so a page resting at the edge does not flicker; state only changes when a line is crossed.
  const onScroll = useCallback((e: UIEvent<HTMLElement>) => {
    const y = e.currentTarget.scrollTop;
    setScrolled((was) => (was ? y > 8 : y > 32));
  }, []);

  const load = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    // What the phone kept shows first (own sign-in only), then the real answer replaces it.
    const fresh = viewing ? () => {} : paintFirst<StudentHome>("/api/student/home", (h) => { setHome(h); setErr(null); });
    try {
      setHome(await api.home());
      setErr(null);
      setStamp((s) => s + 1);
    } catch (e) {
      if (e instanceof SessionExpiredError && !viewing) { signOut(); return; }
      setErr(e instanceof Error ? e.message : "Could not load your page");
    } finally { fresh(); busy.current = false; }
  }, [api, viewing, signOut]);

  const loadDoubts = useCallback(async () => {
    try { setDoubts(await api.doubts()); } catch { /* the Doubts page asks again when opened */ }
  }, [api]);

  useEffect(() => { void load(); void loadDoubts(); }, [load, loadDoubts]);
  useLive(TOPICS, () => { void load(); });
  useLive(["doubts"], () => { void loadDoubts(); });
  usePackUpdates(!viewing);

  // The page may stay open all day: the clock moves the "on now" card and rolls homework over.
  useEffect(() => {
    const t = window.setInterval(() => setAt(new Date()), 30_000);
    const wake = () => { if (document.visibilityState === "visible") setAt(new Date()); };
    document.addEventListener("visibilitychange", wake);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", wake); };
  }, []);
  const today = isoDay(at);
  const now = clock(at);
  // A new day is a new timetable, attendance and homework list.
  useEffect(() => { if (home && home.today !== today) void load(); }, [home, today, load]);
  useEffect(() => { if (home && tab === null) setTab(openingTab(home, now), { replace: true }); }, [home, tab, now, setTab]);

  const go = useCallback((t: STab, opts?: { teacher?: string }) => {
    if (opts?.teacher) setPick(opts.teacher);
    setTab(t);
  }, [setTab]);

  const bell = useMemo<BellSource>(() => ({ list: api.bell, read: api.readBell, readAll: api.readAllBell }), [api]);
  const name = home?.me.name ?? viewing?.name ?? "";
  const unread = doubts ? unreadDoubts(doubts) : 0;
  const slot = slotTab(home, now);
  const scroll = useScrollMemory(tab ?? "");
  // The back button: from any tab to the home slot (Now or Home).
  useBackHome(!tab || barKeyOf(tab, slot) === "slot", () => setTab(slot));
  const onBarTap = (t: BarTap) => {
    if (t.kind === "more") setMoreOpen(true);
    else if (t.kind === "top") scroll.toTop();
    else go(t.tab);
  };
  const page = (k: STab): ReactNode => {
    if (!home) return null;
    switch (k) {
      case "now": return <StudentNow home={home} today={today} now={now} go={go} doubts={doubts} />;
      case "home": return <StudentHomePage home={home} api={api} today={today} now={now} go={go} viewing={!!viewing} onChanged={() => void load()} />;
      case "week": return <StudentWeek home={home} today={today} now={now} />;
      case "attendance": return <StudentAttendance home={home} api={api} stamp={stamp} />;
      case "homework": return <StudentHomework home={home} today={today} now={now} />;
      case "material": return <StudentMaterial home={home} />;
      case "notices": return <StudentNotices home={home} api={api} today={today} viewing={!!viewing} onChanged={() => void load()} />;
      case "doubts": return viewing
        ? <DoubtsPrivate list={doubts} />
        : <StudentDoubts api={api} list={doubts} reload={() => void loadDoubts()} pick={pick} clearPick={() => setPick(null)} />;
      case "settings": return <StudentSettings home={home} api={api} viewing={!!viewing} />;
    }
  };
  if (must === null) return <div className="sapp"><div className="s-loading" aria-busy="true"><span /><span /><span /></div></div>;
  if (must.length > 0) {
    return <MustAnswer api={api} queue={must} today={today} onSignOut={signOut} onBirthDateGiven={onBirthDateGiven}
      onAnswered={(r) => { setMust((q) => (q ?? []).filter((x) => x.id !== r.id)); void load(); }} />;
  }
  return (
    <StudentFilesProvider api={api} onError={setFileErr}>
    <div className={`sapp${viewing ? " viewing" : ""}`} data-ui-app="student" data-ui-place={tab ?? "home"}>
      {viewing && (
        <div className="s-viewing" role="status">
          <span>Viewing as <b>{viewing.name}</b> · what the student sees</span>
          <button type="button" className="s-btn sm" onClick={viewing.onClose} autoFocus>Back to Users &amp; roles</button>
        </div>
      )}
      <div className="s-tophost">
      <AppTop name={name} role={`Student${home ? ` · ${home.me.stream}` : ""}`} tucked={scrolled} locked={!!viewing}
        detail={home ? `${home.me.rollNo} · ${home.me.className}` : undefined}
        bell={<NotificationBell source={bell} readOnly={!!viewing} onOpen={(n) => { const p = placeFor(n.kind); if (p) go(p); }} />} />
      </div>
      {wide ? (
      <nav className="s-nav" aria-label="Main">
        {TABS.map(([k, label, ic]) => (
          <button key={k} type="button" aria-current={tab === k ? "page" : undefined} onClick={() => go(k)}>
            <span className="s-nav-ic"><Icon d={S_ICONS[ic]} size={20} /></span>
            <span>{label}</span>
            {k === "homework" && home && home.homework.open.length > 0 && <span className="s-count">{home.homework.open.length}</span>}
            {k === "home" && home && home.requests > 0 && <span className="s-count">{home.requests}</span>}
            {k === "doubts" && unread > 0 && <span className="s-count">{unread}</span>}
          </button>
        ))}
      </nav>
      ) : (
        <StudentBar tab={tab ?? slot} slot={slot} homework={home?.homework.open.length ?? 0} requests={home?.requests ?? 0}
          moreCount={moreCount(unread, home?.requests ?? 0, slot)} onTap={onBarTap} />
      )}
      {!wide && (
        <StudentMore open={moreOpen} tab={tab ?? slot} slot={slot} requests={home?.requests ?? 0} doubtsUnread={unread} onClose={() => setMoreOpen(false)}
          onPick={(t) => { setMoreOpen(false); go(t); }} />
      )}
      <main className="sapp-main" ref={scroll.box} onScroll={onScroll} onScrollCapture={scroll.onScrollCapture}>
        {err && <p className="s-error" role="alert">{err} <button type="button" className="s-link" onClick={() => void load()}>Try again</button></p>}
        <FileProblem text={fileErr} onClose={() => setFileErr(null)} />
        {!home && !err && <div className="s-loading" aria-busy="true"><span /><span /><span /></div>}
        {home && tab && (alive.includes(tab) ? alive : [tab, ...alive]).map((k) => (
          <Activity key={k} mode={k === tab ? "visible" : "hidden"}>
            <div className="s-enter" data-ui-place={k}>{page(k)}</div>
          </Activity>
        ))}
      </main>
    </div>
    </StudentFilesProvider>
  );
}
