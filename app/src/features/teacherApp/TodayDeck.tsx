import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../../store/store";
import { useTeacher } from "./TeacherApp";
import { teacherApi, serverSession, type MyCover } from "./teacherApi";
import {
  coverNote, currentIndex, dayItems, greeting, isoDate, labelFor, othersClass, outcomeOf, stateLine, statusOf, teacherWeek, todayName, useNow, type Item,
} from "./day";
import { classAttendanceApi, meetingKey, type Meeting, type MeetingRef } from "./classAttendance";
import { tick } from "./tick";
import { MarkButton } from "./MarkButton";
import { CHECK, Icon, UP } from "./icons";
import { useLive } from "../../data/api/live";
import { paintFirst } from "../../native";

const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const longDate = (d = new Date()) => d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });

/** Today: the day as a deck of periods, the one happening now held in the middle. */
export function TodayDeck() {
  const store = useStore();
  const { go, narrow, stamp } = useTeacher();
  const now = useNow();
  const week = teacherWeek(store);
  const day = todayName();
  const [covers, setCovers] = useState<MyCover[]>([]);
  const [arrive, setArrive] = useState<Set<string>>(new Set());
  const [pulse, setPulse] = useState(0);
  useLive(["cover", "leave", "timetables"], () => setPulse((n) => n + 1));
  const knownCovers = useRef<Set<string> | null>(null);

  const live = serverSession() && !store.impersonating && !!week?.teacher;
  useEffect(() => {
    if (!live) return;
    let on = true;
    const load = () => teacherApi.covers().then((c) => {
      if (!on) return;
      const known = knownCovers.current;
      if (known) {
        const fresh = c.filter((x) => !known.has(x.id)).map((x) => x.id);
        if (fresh.length) {
          setArrive(new Set(fresh));
          setTimeout(() => on && setArrive(new Set()), 1300);
        }
      }
      knownCovers.current = new Set(c.map((x) => x.id));
      setCovers(c);
    }).catch(() => { /* shown without cover; the next load tries again */ });
    void load();
    return () => { on = false; };
  }, [live, stamp, pulse]);

  // Today's attendance sheets, for the "Mark attendance" button on each class.
  const [taken, setTaken] = useState<Map<string, Meeting>>(new Map());
  const [attPulse, setAttPulse] = useState(0);
  useLive(["class-attendance"], () => setAttPulse((n) => n + 1));
  useEffect(() => {
    if (!live) return;
    let on = true;
    // What the phone kept shows first; the real answer replaces it.
    const fresh = paintFirst<{ meetings: Meeting[] }>("/api/class-attendance/mine?days=1", (r) => { if (on) setTaken(new Map(r.meetings.map((m) => [meetingKey(m), m]))); });
    classAttendanceApi.mine(1)
      .then((r) => { if (on) setTaken(new Map(r.meetings.map((m) => [meetingKey(m), m]))); })
      .catch(() => { /* the cards show without the button; the next change tries again */ })
      .finally(fresh);
    return () => { on = false; fresh(); };
  }, [live, stamp, pulse, attPulse]);

  const list = useMemo(() => (week && day ? dayItems(week, day, covers) : []), [week, day, covers]);

  if (!week) return <Empty title="Nothing published yet" body="Your day appears here the moment a timetable goes live." />;
  if (!week.teacher) {
    const linked = !!store.effectiveUser?.teacherId || !!store.effectiveUser?.teacherCode;
    return linked
      ? <Empty title="No classes for you in this timetable yet" body={`You were added after “${week.timetable.name}” was made. Your day will appear once the next timetable includes you.`} />
      : <Empty title="This account is not linked to a teacher" body="Ask the registrar to link it, and your day will appear here." />;
  }
  const who = store.effectiveUser?.name ?? week.teacher.name;

  return (
    <div className="today">
      <Brief list={list} now={now} who={who} sunday={!day} />
      {list.length
        ? <Deck list={list} now={now} narrow={narrow} arrive={arrive} taken={taken}
            onDecline={(id) => go("messages", { decline: id })}
            onAttend={(m) => go("attendance", { attend: m })} />
        : <section className="deckwrap"><div className="t-empty" style={{ margin: "auto" }}><b>No teaching today</b></div></section>}
    </div>
  );
}

function Empty({ title, body }: { title: string; body: string }) {
  return <div className="tpage"><div className="tpage-in"><div className="t-empty"><b>{title}</b>{body}</div></div></div>;
}

function Brief({ list, now, who, sunday }: { list: Item[]; now: number; who: string; sunday: boolean }) {
  const t = list.filter((it) => it.kind === "class");
  const sl = sunday ? { live: false, text: "No classes today" } : stateLine(list, now);
  const run = list.find((it) => now >= it.s && now < it.e && it.kind === "class");
  const nx = t.find((it) => it.s > now);
  const left = t.filter((it) => it.e > now).length;
  const cover = list.filter((it) => it.cover).length;
  return (
    <section className="brief">
      <div>
        <p className="date">{longDate()}</p>
        <h1>{greeting(now)}, {who}</h1>
        <div className="stateline"><span className={`pulse${sl.live ? "" : " off"}`} />{sl.text}</div>
      </div>
      <div className="nextup">
        <div className="k">{run ? "After this" : "Next class"}</div>
        {nx?.lesson
          ? <div className="v">{nx.lesson.subjectName} <span>· {nx.start}{nx.lesson.roomName ? ` · ${nx.lesson.roomName}` : ""}</span></div>
          : <div className="v">None left today</div>}
      </div>
      <dl className="daysum">
        <div><dt>Classes today</dt><dd>{t.length}</dd></div>
        <div><dt>Still to teach</dt><dd>{left}</dd></div>
        <div><dt>Cover</dt><dd className={cover ? "cv" : ""}>{cover}</dd></div>
        <div><dt>Last bell</dt><dd>{t.length ? t[t.length - 1].end : "—"}</dd></div>
      </dl>
    </section>
  );
}

/** The class meeting a card is, as the attendance server knows it. The button shows all day; markWindow says when it scans. */
function attendanceOf(it: Item, taken: Map<string, Meeting>): { ref: MeetingRef; meeting: Meeting } | null {
  if (it.kind !== "class" || !it.lesson) return null;
  const ref = { date: isoDate(new Date()), period: it.n, classId: it.lesson.sectionId };
  const meeting = taken.get(meetingKey(ref));
  return meeting ? { ref, meeting } : null;
}

function Card({ it, now, onDecline, att, onAttend }: {
  it: Item; now: number; onDecline: (id: string) => void;
  att: { ref: MeetingRef; meeting: Meeting } | null; onAttend: (m: MeetingRef) => void;
}) {
  const st = statusOf(it, now);
  if (it.kind === "lunch") return (
    <><div className="c-label">{labelFor(it, now)}</div><h2 className="c-sub">Lunch</h2><div className="c-time" style={{ marginTop: 4 }}>{it.start} – {it.end}</div></>
  );
  const isClass = it.kind === "class";
  const outcome = outcomeOf(att?.meeting);
  const note = att ? coverNote(att.meeting, st === "past") : null;
  const c = it.cover;
  return (
    <>
      <div className="c-top"><span className="c-per">Period {it.n}</span><span className="c-time">{it.start} – {it.end}</span></div>
      {st === "now" && isClass && <div className="c-bar"><i style={{ ["--p" as string]: ((now - it.s) / (it.e - it.s)).toFixed(3) }} /></div>}
      <div className="c-label">
        {st === "now" && isClass && <span className="pulse" />}
        {st === "past" && isClass && outcome === "taught" && <Icon d={CHECK} size={16} />}
        {labelFor(it, now, outcome)}
      </div>
      {!it.lesson ? <h2 className="c-sub">Free period</h2> : <>
        <h2 className="c-sub">{it.lesson.subjectName}</h2>
        <dl className="c-meta">
          <div><dt>Class</dt><dd>{it.lesson.sectionName}</dd></div>
          <div><dt>Room</dt><dd>{it.lesson.roomName ?? "—"}</dd></div>
        </dl>
        {c && (
          <div className="c-cover">
            {c.declined && !c.declined.answer ? "Cover · waiting for the office" : `Cover for ${c.absentName}`}
            {!c.declined && !c.started && st !== "past" &&
              <button onClick={(e) => { e.stopPropagation(); onDecline(c.id); }}>Can’t take it?</button>}
          </div>
        )}
        {note && <div className="c-cover">{note}</div>}
        {att && !othersClass(att.meeting) && <MarkButton meeting={att.meeting} now={new Date()} onOpen={() => onAttend(att.ref)} />}
      </>}
    </>
  );
}
const cardClass = (it: Item, now: number, arrive: boolean) =>
  ["card", it.kind === "lunch" ? "lunch" : it.kind === "free" ? "free" : "", statusOf(it, now), it.cover ? "cover" : "", arrive ? "arrive" : ""]
    .filter(Boolean).join(" ");

function Deck({ list, now, narrow, arrive, taken, onDecline, onAttend }: {
  list: Item[]; now: number; narrow: boolean; arrive: Set<string>; taken: Map<string, Meeting>;
  onDecline: (id: string) => void; onAttend: (m: MeetingRef) => void;
}) {
  const deck = useRef<HTMLDivElement>(null);
  const cards = useRef<(HTMLElement | null)[]>([]);
  const last = useRef(-1);
  const raf = useRef(0);
  const [on, setOn] = useState(-1);
  const ci = currentIndex(list, now);
  const ciRef = useRef(ci); ciRef.current = ci;

  const centerOf = (el: HTMLElement) => el.offsetTop + el.offsetHeight / 2;
  // Phones snap each period to the middle too, with a lighter depth so the cards stay readable.
  const soft = useRef(narrow);
  soft.current = narrow;
  const scrollToCard = useCallback((i: number, smooth: boolean) => {
    const d = deck.current, el = cards.current[i];
    if (!d || !el) return;
    d.scrollTo({ top: centerOf(el) - d.clientHeight / 2, behavior: smooth && !reduce() ? "smooth" : "auto" });
  }, []);

  /** Scroll-driven depth: cards tilt back, shrink, dim and soften as they leave the centre. */
  const paint = useCallback(() => {
    raf.current = 0;
    const d = deck.current, els = cards.current.filter(Boolean) as HTMLElement[];
    if (!d || !els.length) return;
    const mid = d.scrollTop + d.clientHeight / 2, step = els[0].offsetHeight + 22, still = reduce(), k = soft.current ? 0.5 : 1;
    let best = 0, bd = Infinity;
    els.forEach((el, i) => {
      const dist = (centerOf(el) - mid) / step, a = Math.min(Math.abs(dist), 2.2);
      el.style.opacity = (1 - Math.min(a, 1.5) * 0.4 * k).toFixed(3);
      el.style.transform = still ? "none"
        : `perspective(1100px) translateY(${(-dist * 12 * k).toFixed(1)}px) rotateX(${(Math.max(-1.6, Math.min(1.6, dist)) * -10 * k).toFixed(2)}deg) scale(${(1 - a * 0.075 * k).toFixed(3)})`;
      el.style.filter = still || soft.current || a < 0.3 ? "none" : `blur(${((a - 0.3) * 0.9).toFixed(2)}px)`;
      const gap = Math.abs(centerOf(el) - mid);
      if (gap < bd) { bd = gap; best = i; }
    });
    if (best !== last.current) {
      if (last.current >= 0) {
        const n = Math.min(Math.abs(best - last.current), 4), landing = best === ciRef.current;
        for (let k = 0; k < n; k++) setTimeout(() => tick(k === n - 1 && landing), k * 28);
      }
      last.current = best; setOn(best);
    }
  }, []);
  const onScroll = () => { if (!raf.current) raf.current = requestAnimationFrame(paint); };

  // Open on the period happening now, silently.
  useLayoutEffect(() => {
    scrollToCard(ciRef.current, false);
    last.current = -1; paint();
    if (!narrow) deck.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [narrow, list.length]);
  useEffect(() => {
    const d = deck.current; if (!d) return;
    const ro = new ResizeObserver(() => paint());
    ro.observe(d);
    return () => { ro.disconnect(); cancelAnimationFrame(raf.current); };
  }, [paint]);

  // When the clock moves the day on, follow it, unless the teacher has scrolled away to look.
  const prevCi = useRef(ci);
  useEffect(() => {
    if (prevCi.current !== ci && on === prevCi.current) scrollToCard(ci, true);
    prevCi.current = ci;
  }, [ci, on, scrollToCard]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    scrollToCard(Math.max(0, Math.min(list.length - 1, last.current + (e.key === "ArrowDown" ? 1 : -1))), true);
  };
  const key = (it: Item) => it.cover?.id ?? `${it.kind}-${it.n}`;

  return (
    <section className="deckwrap">
      <div className="deck" ref={deck} tabIndex={0} aria-label="Today's periods" role="list" onScroll={onScroll} onKeyDown={onKey}>
        <div className="deckcol">
          {list.map((it, i) => (
            <article key={key(it)} ref={(el) => { cards.current[i] = el; }} role="listitem"
              className={cardClass(it, now, !!it.cover && arrive.has(it.cover.id))}
              onClick={() => { if (i !== last.current) scrollToCard(i, true); }}>
              <Card it={it} now={now} onDecline={onDecline} att={attendanceOf(it, taken)} onAttend={onAttend} />
            </article>
          ))}
        </div>
      </div>
      <div className="rail">
        {list.map((it, i) => (
          <button key={key(it)} aria-label={it.kind === "lunch" ? "Lunch" : `Period ${it.n}`} aria-current={i === on ? "true" : "false"}
            className={[i === on ? "on" : "", i === ci && statusOf(it, now) === "now" ? "is-live" : "", it.cover ? "cv" : ""].filter(Boolean).join(" ")}
            onClick={() => scrollToCard(i, true)}>
            <span>{it.kind === "lunch" ? "Lunch" : `P${it.n}`}</span><i />
          </button>
        ))}
      </div>
      <button className="backnow" hidden={on === ci || on < 0} onClick={() => scrollToCard(ci, true)}>
        <Icon d={UP} size={16} /><span>Back to now</span>
      </button>
    </section>
  );
}
