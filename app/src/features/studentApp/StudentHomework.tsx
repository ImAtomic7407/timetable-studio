import type { StudentHome } from "./studentApi";
import { dayWords, longDate, rollHomework } from "./portal";
import { HomeworkItem, NoticeList, PastHomework, Section } from "./parts";

/**
 * What to do and by when, under each due day, soonest first. A piece moves to
 * the short "already due" list once its class is over, and leaves the page a
 * month after.
 */
export function StudentHomework({ home, today, now }: { home: StudentHome; today: string; now: string }) {
  const hw = rollHomework(home.homework, today, now);
  return (
    <div className="s-page s-homework">
      <header className="s-hello"><h1>Homework</h1><p>{home.me.className}</p></header>
      <div className="s-cols">
        <div className="s-col">
          {!hw.groups.length && <div className="s-card s-calm"><b>No homework due</b><p>New homework from your teachers shows here.</p></div>}
          {hw.groups.map((g) => (
            <Section key={g.date} title={dayWords(g.date, today)} aside={g.date === today || dayWords(g.date, today) === "Tomorrow" ? longDate(g.date) : undefined}>
              <ul className="s-hws">{g.items.map((h) => <HomeworkItem key={h.id} h={h} today={today} />)}</ul>
            </Section>
          ))}
          {hw.past.length > 0 && (
            <Section title="Already due" aside="Last 30 days">
              <PastHomework items={hw.past} today={today} />
            </Section>
          )}
        </div>
        <div className="s-col">
          <Section title="Notice board">
            <NoticeList notices={home.notices} today={today} />
          </Section>
        </div>
      </div>
    </div>
  );
}
