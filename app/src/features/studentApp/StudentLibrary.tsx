import { useEffect, useState } from "react";
import { durationText, monthName } from "@core";
import { dayLabel, monthBar, showMine, type MyLibrary } from "../library/library";
import type { StudentApi } from "./studentApi";
import { Section } from "./parts";

/**
 * Home's library card: the hours this month asks for, what is done, what is
 * left, the days left and about how much a day. Hidden when the student has no
 * library hours. The student only reads; hours are given and days set at the desk.
 */
export function StudentLibraryView({ mine }: { mine: MyLibrary | null }) {
  if (!showMine(mine) || !mine?.month) return null;
  const m = mine.month;
  const bar = monthBar(m);
  const days = mine.days.filter((d) => d.total > 0).slice(0, 3);
  return (
    <Section title="Library hours" className="s-lib">
      <div className="s-card">
        <dl className="s-lib-figs">
          <div><dt>Given</dt><dd>{bar.owed}</dd></div>
          <div><dt>Done</dt><dd>{bar.done}</dd></div>
          <div><dt>Left</dt><dd className={m.left > 0 ? "is-left" : "is-done"}>{bar.left}</dd></div>
        </dl>
        <span className="s-lib-bar" role="img" aria-label={`${bar.percent}% of ${monthName(m.month)}'s library hours done`}>
          <i style={{ width: `${bar.percent}%` }} />
        </span>
        <p className="s-lib-pace">
          {m.left <= 0 ? `All done for ${monthName(m.month)}.`
            : `${mine.pace.daysLeft} ${mine.pace.daysLeft === 1 ? "day" : "days"} left · about ${durationText(mine.pace.perDay)} a day`}
        </p>
        {m.carried > 0 && <p className="s-lib-note">Includes {durationText(m.carried)} carried from last month.</p>}
        {days.length > 0 && (
          <ul className="s-lib-days" aria-label="Last days in the library">
            {days.map((d) => <li key={d.day}><span>{dayLabel(d.day)}</span><b>{durationText(d.total)}</b></li>)}
          </ul>
        )}
      </div>
    </Section>
  );
}

/** Loads the student's own hours; says nothing when they cannot be read. */
export function StudentLibrary({ api }: { api: StudentApi }) {
  const [mine, setMine] = useState<MyLibrary | null>(null);
  useEffect(() => {
    let gone = false;
    api.library().then((r) => { if (!gone) setMine(r); }, () => { /* no card */ });
    return () => { gone = true; };
  }, [api]);
  return <StudentLibraryView mine={mine} />;
}
