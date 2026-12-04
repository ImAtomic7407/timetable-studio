import type { DoubtList, StudentApi, StudentHome, TodayClass } from "./studentApi";
import { StudentCard } from "./StudentCard";
import { StudentRequests } from "./StudentRequests";
import { StudentLibrary } from "./StudentLibrary";
import {
  blocks, firstName, greeting, longDate, lunch, nowCard, percent, periodWords, rollHomework, standingWords, teacherRefFor, toMin,
  type Block, type NowCard,
} from "./portal";
import { HomeworkItem, Icon, NoticeList, Ring, S_ICONS, Section } from "./parts";
import type { STab } from "./portal";

function MarkLine({ c }: { c: NowCard }) {
  if (c.mark === "present") return <p className="s-mark ok"><Icon d='<path d="M3.5 9.5l3.5 3.5 7.5-8"/>' />You're marked present{c.markAt ? ` · ${c.markAt}` : ""}</p>;
  if (c.mark === "absent") return <p className="s-mark bad">Marked absent in this class</p>;
  if (c.mark === "open") return <p className="s-mark">Attendance is being taken · show your card to the teacher</p>;
  return null;
}
const who = (c: { room: string | null; teacher: string | null }) => [c.room, c.teacher].filter(Boolean).join(" · ");

/** The big card: the class on now, else the next one, else the day is done. */
function Hero({ home, now }: { home: StudentHome; now: string }) {
  const c = nowCard(home, now);
  if (c.state === "none") return <div className="s-hero calm"><h2>No classes today</h2><p className="s-hero-sub">Your week is on the Timetable page.</p></div>;
  if (c.state === "after") {
    const done = blocks(home.todayClasses, home.grid.lunchAfter).at(-1)?.end;
    return <div className="s-hero calm"><h2>Classes are over for today</h2><p className="s-hero-sub">The last one ended at {done}.</p></div>;
  }
  const on = c.state === "during";
  const wait = c.start ? toMin(c.start) - toMin(now) : 0;
  return (
    <div className="s-hero">
      <div className="s-hero-top">
        <p className="s-kicker">{on ? <><span className="s-dot" />On now</> : c.state === "before" ? "First class" : "Next class"}</p>
        <p className="s-hero-time">
          {c.start}–{c.end}
          {on ? ` · ${c.minutesLeft} min left` : wait <= 60 ? ` · in ${wait} min` : ""}
        </p>
      </div>
      <h2>{c.title}</h2>
      <p className="s-hero-sub">{who(c)}</p>
      {on && <span className="s-bar" aria-hidden="true"><i className={`w${Math.round(c.progress * 20) * 5}`} /></span>}
      {on && <MarkLine c={c} />}
      {c.next && (
        <div className="s-hero-next">
          <span>Next</span>
          <div><b>{c.next.title}</b><small>{c.next.start}{c.next.room ? ` · ${c.next.room}` : ""}</small></div>
        </div>
      )}
    </div>
  );
}

const whoB = (b: Block<TodayClass>) => who({ room: b.roomName || null, teacher: (b.periods[0].cover ? `${b.periods[0].cover} (for ${b.teacherName})` : b.teacherName) || null });

/** The whole day as a strip: finished classes dimmed, the one on now marked, the rest to come. */
function DayStrip({ home, now }: { home: StudentHome; now: string }) {
  const all = blocks(home.todayClasses, home.grid.lunchAfter);
  if (!all.length) return null;
  const l = lunch(home.grid);
  const t = toMin(now);
  return (
    <Section title="Your day" aside={`Done by ${all[all.length - 1].end}`}>
      <ol className="s-later s-strip">
        {all.map((b, i) => {
          const state = toMin(b.end) <= t ? "done" : toMin(b.start) <= t ? "on" : "";
          const prevLast = i > 0 ? all[i - 1].last : 0;
          return (
            <li key={b.first} className="s-strip-item">
              {l && prevLast <= l.after && b.first > l.after && <p className="s-lunch">Lunch · {l.start}–{l.end}</p>}
              <div className={`s-later-row ${state}`} aria-current={state === "on" ? "true" : undefined}>
                <span className="s-later-time">{b.start}</span>
                <div><b>{b.subjectName}{b.kind === "lab" ? " — Lab" : ""}</b><small>{whoB(b)}</small></div>
                <span className="s-later-p">{state === "on" ? "On now" : periodWords(b)}</span>
              </div>
            </li>
          );
        })}
      </ol>
    </Section>
  );
}

/** Now: the class on now, what to do about it, and the day. Opens from half an hour before the first class. */
export function StudentNow({ home, today, now, go, doubts }: {
  home: StudentHome; today: string; now: string; doubts: DoubtList | null;
  go: (t: STab, opts?: { teacher?: string }) => void;
}) {
  const c = nowCard(home, now);
  const ref = teacherRefFor(c.teacher, doubts?.teachers ?? []);
  const live = c.state === "during" || c.state === "before" || c.state === "between";
  return (
    <div className="s-page s-now">
      <header className="s-hello">
        <p>{longDate(today)} · {now}</p>
        <h1>{greeting(now)}, {firstName(home.me.name)}</h1>
      </header>
      <div className="s-cols">
        <div className="s-col">
          <Hero home={home} now={now} />
          {live && (
            <div className="s-actions" role="group" aria-label="This class">
              {ref && <button type="button" className="s-btn" onClick={() => go("doubts", { teacher: ref })}>Ask a doubt</button>}
              <button type="button" className="s-btn quiet" onClick={() => go("homework")}>Homework</button>
              <button type="button" className="s-btn quiet" onClick={() => go("material")}>Material</button>
            </div>
          )}
        </div>
        <div className="s-col"><DayStrip home={home} now={now} /></div>
      </div>
    </div>
  );
}

/** Home: who I am, what the office asked me for, my attendance, the notice board. */
export function StudentHomePage({ home, api, today, now, go, viewing, onChanged }: {
  home: StudentHome; api: StudentApi; today: string; now: string; viewing: boolean;
  go: (t: STab) => void; onChanged: () => void;
}) {
  const pct = percent(home.attendance.present, home.attendance.total);
  const low = pct !== null && pct < 75;
  const hw = rollHomework(home.homework, today, now);
  const latest = home.material.flatMap((g) => g.items.map((m) => ({ ...m, subject: g.subject })))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 3);
  return (
    <div className="s-page s-today">
      <header className="s-hello">
        <p>{longDate(today)}</p>
        <h1>{greeting(now)}, {firstName(home.me.name)}</h1>
      </header>
      <div className="s-cols">
        <div className="s-col">
          <StudentCard home={home} api={api} viewing={viewing} details />
          {(home.requests > 0 || !viewing) && (
            <Section title="From the office">
              <StudentRequests api={api} today={today} count={home.requests} viewing={viewing} onChanged={onChanged} />
              {home.requests === 0 && <p className="s-empty">The office is not waiting on anything from you.</p>}
            </Section>
          )}
          <button type="button" className="s-card s-att" onClick={() => go("attendance")}>
            <Ring pct={pct} />
            <span>
              <b>Attendance</b>
              <small className={low ? "bad" : "ok"}>{home.attendance.total ? standingWords(home.attendance.present, home.attendance.total) : "No classes counted yet"}</small>
              <small className="s-att-n">{home.attendance.present} of {home.attendance.total} classes</small>
            </span>
          </button>
          <StudentLibrary api={api} />
        </div>
        <div className="s-col">
          <Section title="Notice board" aside={<button type="button" className="s-link" onClick={() => go("notices")}>All notices</button>}>
            <NoticeList notices={home.notices} today={today} limit={4} />
          </Section>
          <Section title="Homework" aside={<button type="button" className="s-link" onClick={() => go("homework")}>All homework</button>}>
            {hw.open.length
              ? <ul className="s-hws">{hw.open.slice(0, 3).map((h) => <HomeworkItem key={h.id} h={h} today={today} />)}</ul>
              : <p className="s-empty">No homework due. Well done.</p>}
            {hw.open.length > 3 && <p className="s-more">{hw.open.length - 3} more on the Homework page</p>}
          </Section>
          {latest.length > 0 && (
            <Section title="New study material" aside={<button type="button" className="s-link" onClick={() => go("material")}>All material</button>}>
              <ul className="s-files">
                {latest.map((m) => (
                  <li key={m.id}>
                    <button type="button" onClick={() => go("material")}>
                      <span className="s-file-ic"><Icon d={S_ICONS.material} /></span>
                      <span><b>{m.title}</b><small>{m.subject} · {m.teacherName}{m.files.length > 1 ? ` · ${m.files.length} files` : ""}</small></span>
                    </button>
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </div>
      </div>
    </div>
  );
}
