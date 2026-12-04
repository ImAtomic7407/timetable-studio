import { useState } from "react";
import type { StudentHome } from "./studentApi";
import { blocks, lunch, periodWords, toMin, weekDates } from "./portal";

/**
 * The class's week. On a phone one day at a time under a row of day chips; on a
 * wide screen all six days side by side (the same markup, CSS decides).
 */
export function StudentWeek({ home, today, now }: { home: StudentHome; today: string; now: string }) {
  const dates = weekDates(today);
  const todayName = dates.find((d) => d.date === today)?.day;
  const [day, setDay] = useState(todayName ?? "Monday");
  const l = lunch(home.grid);
  const t = toMin(now);
  return (
    <div className="s-page s-week">
      <header className="s-hello">
        <h1>Timetable</h1>
        <p>{home.me.className}</p>
      </header>
      <div className="s-chips" role="tablist" aria-label="Day">
        {dates.map((d) => (
          <button key={d.day} type="button" role="tab" aria-selected={day === d.day} className={d.date === today ? "is-today" : ""} onClick={() => setDay(d.day)}>
            <span>{d.day.slice(0, 3)}</span><b>{Number(d.date.slice(8))}</b>
          </button>
        ))}
      </div>
      <div className="s-weekgrid">
        {dates.map((d) => {
          const periods = home.week.find((w) => w.day === d.day)?.periods ?? [];
          const list = blocks(periods, home.grid.lunchAfter);
          const isToday = d.date === today;
          return (
            <section key={d.day} className={`s-day${day === d.day ? " on" : ""}${isToday ? " is-today" : ""}`} aria-label={d.day}>
              <h2>{d.day.slice(0, 3)} <span>{Number(d.date.slice(8))}</span></h2>
              {!list.length && <p className="s-empty">No classes</p>}
              <ol>
                {list.map((b, i) => {
                  const on = isToday && toMin(b.start) <= t && t < toMin(b.end);
                  const past = isToday && t >= toMin(b.end);
                  const lunchBefore = !!l && i > 0 && list[i - 1].last <= l.after && b.first > l.after;
                  return (
                    <li key={b.first} className="s-slot-wrap">
                      {lunchBefore && <p className="s-lunch-line"><span>Lunch {l!.start}–{l!.end}</span></p>}
                      <div className={`s-slot${on ? " on" : ""}${past ? " past" : ""}`}>
                        <span className="s-slot-time"><b>{b.start}</b><small>{b.end}</small></span>
                        <div className="s-slot-card">
                          <p className="s-slot-p">{periodWords(b)}{b.kind === "lab" ? " · Lab" : ""}{on && <span className="s-now-pill">On now</span>}</p>
                          <b>{b.subjectName}</b>
                          <small>{[b.roomName, b.teacherName].filter(Boolean).join(" · ")}</small>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>
          );
        })}
      </div>
    </div>
  );
}
