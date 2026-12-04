import { dayOf } from "../../domain/dayOf";
import type { StudentHome } from "./studentApi";
import { shortDate } from "./portal";
import { Section } from "./parts";
import { StudentFiles } from "./studentFiles";

/** Files the class's teachers have shared, under each subject: every post with each of its files and captions. */
export function StudentMaterial({ home }: { home: StudentHome }) {
  return (
    <div className="s-page s-material">
      <header className="s-hello"><h1>Material</h1><p>Shared by your teachers with {home.me.className}</p></header>
      {!home.material.length && <div className="s-card s-calm"><b>Nothing shared yet</b><p>Notes and files your teachers share with your class show here.</p></div>}
      <div className="s-matgrid">
        {home.material.map((g) => {
          const n = g.items.reduce((sum, m) => sum + m.files.length, 0);
          return (
            <Section key={g.subject} title={g.subject} aside={`${n} file${n === 1 ? "" : "s"}`}>
              <ul className="s-posts">
                {g.items.map((m) => (
                  <li key={m.id} className="s-post">
                    <b data-ui-skip>{m.title}</b>
                    {m.note && <em data-ui-skip>{m.note}</em>}
                    <small>{m.teacherName} · {shortDate(dayOf(m.updatedAt))}</small>
                    <StudentFiles post={{ area: "material", id: m.id }} files={m.files} />
                  </li>
                ))}
              </ul>
            </Section>
          );
        })}
      </div>
    </div>
  );
}
