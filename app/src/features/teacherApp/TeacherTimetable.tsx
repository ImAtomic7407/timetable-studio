import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../../store/store";
import type { Day } from "../../domain/types";
import { useLive } from "../../data/api/live";
import { useTeacher } from "./TeacherApp";
import { serverSession, teacherApi, type MyCover } from "./teacherApi";
import { coverDates, isoDate, teacherWeek, todayName, weekDates, type Lesson, type TeacherWeek } from "./day";

type Mode = "mine" | "all";

/** My week, or any class's week as its students see it. */
export function TeacherTimetable() {
  const store = useStore();
  const { narrow, go, stamp, focusCover, clearFocus } = useTeacher();
  const week = teacherWeek(store);
  const today = todayName();
  const [mode, setMode] = useState<Mode>("mine");
  const [day, setDay] = useState<Day>(today ?? "Monday");
  const firstYours = week ? week.sections.find((s) => week.mySections.has(s.id)) ?? week.sections[0] : undefined;
  const [sectionId, setSectionId] = useState<string | undefined>(firstYours?.id);
  const dates = useMemo(() => weekDates(), []);
  const covers = useWeekCovers(dates, !!week?.teacher && !store.impersonating, stamp);
  const coverAt = (d: Day, n: number) => covers.find((c) => c.date === dates.get(d) && c.period === n) ?? null;
  const focused = covers.find((c) => c.id === focusCover) ?? null;
  const focusDay = focused ? dayOf(dates, focused.date) : undefined;

  // Opened from a cover notice: show My week, on that day if it is this week, with the period picked out.
  useEffect(() => {
    if (!focused) return;
    setMode("mine"); if (focusDay) setDay(focusDay);
    const t = setTimeout(clearFocus, 4000);
    return () => clearTimeout(t);
  }, [focused, focusDay, clearFocus]);

  if (!week) return (
    <div className="tpage"><div className="tpage-in"><div className="t-empty"><b>Nothing published yet</b>Your week appears here the moment a timetable goes live.</div></div></div>
  );
  const mine = mode === "mine";
  const section = week.sections.find((s) => s.id === sectionId) ?? week.sections[0];
  const at = (d: Day, n: number): Lesson | null => {
    if (!mine) return section ? week.forSection(section.id, d, n) : null;
    const c = coverAt(d, n);
    return c ? { sectionId: c.sectionId, sectionName: c.sectionName, subjectName: c.subjectName, roomName: c.roomName } : week.mine(d, n);
  };
  const cv = (d: Day, n: number) => (mine ? coverAt(d, n) : null);
  const exists = (d: Day, n: number) => week.exists(d, n);
  const second = (l: Lesson) => (mine ? l.sectionName : l.teacherName ?? "");
  const focus = focused?.id ?? null;

  return (
    <div className="tpage"><div className="tpage-in">
      <div className="tt-head">
        <div>
          <h1 className="pt">{mine ? "My week" : section?.name}</h1>
          <p className="tlede">{mine
            ? "Every class you teach this week, and any class you are covering."
            : "The full week for one class, as its students see it."}</p>
        </div>
        <div className="seg" role="group" aria-label="Whose timetable">
          <button aria-pressed={mine} onClick={() => { setMode("mine"); setDay(today ?? "Monday"); }}>My week</button>
          <button aria-pressed={!mine} onClick={() => setMode("all")}>All classes</button>
        </div>
      </div>
      {mine && <CoverList covers={covers} dates={dates} focus={focus}
        onToday={() => go("today")} onDecline={(id) => go("messages", { decline: id })} />}
      {!mine && (
        <div className="classes">
          {week.sections.map((s) => (
            <button key={s.id} aria-pressed={s.id === section?.id} onClick={() => setSectionId(s.id)}>
              {s.name}{week.mySections.has(s.id) && <span className="yours"> · yours</span>}
            </button>
          ))}
        </div>
      )}
      {mine && !week.teacher
        ? <div className="t-empty"><b>No classes for you here yet</b>Once a timetable includes you, your week appears here. “All classes” shows every class’s week now.</div>
        : narrow
          ? <>
              <div className="daypick">
                {week.grid.days.map((d) => (
                  <button key={d} aria-pressed={day === d} onClick={() => setDay(d)}>
                    {d.slice(0, 3)}{d === today ? " · Today" : ""}{mine && covers.some((c) => c.date === dates.get(d)) && <i className="cvdot" aria-label="has cover" />}
                  </button>
                ))}
              </div>
              <DayList week={week} day={day} at={at} cv={cv} focus={focus} exists={exists} second={second} />
            </>
          : <WeekTable week={week} today={today} at={at} cv={cv} focus={focus} exists={exists} second={second} />}
    </div></div>
  );
}

/** This week's and the next fortnight's covers for the signed-in teacher, kept current as the office changes them. */
function useWeekCovers(dates: Map<Day, string>, on: boolean, stamp: number) {
  const [covers, setCovers] = useState<MyCover[]>([]);
  const [pulse, setPulse] = useState(0);
  useLive(["cover", "leave", "timetables"], () => setPulse((n) => n + 1));
  useEffect(() => {
    if (!on || !serverSession()) return;
    let live = true;
    teacherApi.coversOn(coverDates(dates)).then((c) => { if (live) setCovers(c); }).catch(() => { /* shown without cover */ });
    return () => { live = false; };
  }, [dates, on, stamp, pulse]);
  return covers;
}

const dayOf = (dates: Map<Day, string>, iso: string) => [...dates].find(([, x]) => x === iso)?.[0];

const whenLabel = (dates: Map<Day, string>, iso: string) =>
  dayOf(dates, iso) ?? new Date(`${iso}T12:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });

/** The covers still to come, in order, so none is missed. */
function CoverList({ covers, dates, focus, onToday, onDecline }: {
  covers: MyCover[]; dates: Map<Day, string>; focus: string | null;
  onToday: () => void; onDecline: (id: string) => void;
}) {
  const todayIso = isoDate(new Date());
  const ahead = covers.filter((c) => c.date >= todayIso)
    .sort((a, b) => a.date.localeCompare(b.date) || a.period - b.period);
  const ref = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    if (focus) ref.current?.querySelector(".focus")?.scrollIntoView({ block: "nearest" });
  }, [focus]);
  if (!ahead.length) return null;
  return (
    <section className="cvlist" aria-label="Classes you are covering">
      <h2>Classes you are covering <span>{ahead.length}</span></h2>
      <ul ref={ref}>
        {ahead.map((c) => {
          const waiting = !!c.declined && !c.declined.answer;
          const isToday = c.date === todayIso;
          return (
            <li key={c.id} className={c.id === focus ? "focus" : ""}>
              <div className="cv-when"><b>{isToday ? "Today" : whenLabel(dates, c.date)}</b><span>Period {c.period} · {c.start}–{c.end}</span></div>
              <div className="cv-what">
                <b>{c.subjectName}</b>
                <span>{[c.sectionName, c.roomName].filter(Boolean).join(" · ")} · for {c.absentName}</span>
              </div>
              <div className="cv-act">
                <span className={`tag${waiting ? " wait" : ""}`}>{waiting ? "Waiting for the office" : "Yours"}</span>
                {isToday && <button onClick={onToday}>On Today</button>}
                {!c.declined && !c.started && <button onClick={() => onDecline(c.id)}>Can’t take it?</button>}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

type Cells = {
  week: TeacherWeek; at: (d: Day, n: number) => Lesson | null; exists: (d: Day, n: number) => boolean; second: (l: Lesson) => string;
  /** The cover in a slot, on My week. */
  cv: (d: Day, n: number) => MyCover | null; focus: string | null;
};

function WeekTable({ week, today, at, cv, focus, exists, second }: Cells & { today: Day | null }) {
  const { periods, lunchAfter, days } = week.grid;
  return (
    <div className="weekwrap">
      <table className="tweek">
        <thead><tr><th>Day</th>{periods.map((p) => [
          <th key={p.n}>Period {p.n}<span className="t">{p.start}–{p.end}</span></th>,
          p.n === lunchAfter && <th key="lunch" className="lunch">Lunch</th>,
        ])}</tr></thead>
        <tbody>
          {days.map((d) => (
            <tr key={d} className={d === today ? "is-today" : ""}>
              <td className="day">{d}{d === today && <small>Today</small>}</td>
              {periods.map((p) => {
                const l = at(d, p.n), c = cv(d, p.n);
                return [
                  <td key={p.n} className={[exists(d, p.n) ? "" : "none", c ? "cvcell" : "", c && c.id === focus ? "focus" : ""].filter(Boolean).join(" ")}>
                    {c && <span className="tag">Cover</span>}
                    {l && <><div className="code">{l.subjectCode ?? l.subjectName}</div><div className="m">{second(l)}</div><div className="m">{c ? `for ${c.absentName}` : l.roomName}</div></>}
                  </td>,
                  p.n === lunchAfter && <td key="lunch" className="lunch" />,
                ];
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DayList({ week, day, at, cv, focus, exists, second }: Cells & { day: Day }) {
  const { periods, lunchAfter } = week.grid;
  const lunchP = periods.find((p) => p.n === lunchAfter), after = periods.find((p) => p.n === lunchAfter + 1);
  return (
    <ul className="daylist">
      {periods.filter((p) => exists(day, p.n)).map((p) => {
        const l = at(day, p.n), c = cv(day, p.n);
        return [
          <li key={p.n} className={[c ? "cvcell" : "", c && c.id === focus ? "focus" : ""].filter(Boolean).join(" ")}>
            <span className="t"><b>P{p.n}</b>{p.start}</span>
            {l
              ? <span>{c && <><span className="tag">Cover</span> </>}<b>{l.subjectName}</b><br /><span className="e">{[second(l), l.roomName, c && `for ${c.absentName}`].filter(Boolean).join(" · ")}</span></span>
              : <span className="e">Free</span>}
          </li>,
          p.n === lunchAfter && lunchP && after && exists(day, after.n) &&
            <li key="lunch" className="lunch"><span className="t">{lunchP.end}</span><span>Lunch until {after.start}</span></li>,
        ];
      })}
    </ul>
  );
}
