import { NoticeList, Section } from "./parts";
import { StudentRequests } from "./StudentRequests";
import type { StudentApi, StudentHome } from "./studentApi";

/** The notice board, with anything the office is waiting on from the student above it. */
export function StudentNotices({ home, api, today, viewing, onChanged }: { home: StudentHome; api: StudentApi; today: string; viewing: boolean; onChanged: () => void }) {
  return (
    <div className="s-page">
      <header className="s-hello"><h1>Notices</h1><p>From the office and your teachers</p></header>
      {(home.requests > 0) && (
        <Section title="From the office">
          <StudentRequests api={api} today={today} count={home.requests} viewing={viewing} onChanged={onChanged} />
        </Section>
      )}
      <Section title="Notice board"><NoticeList notices={home.notices} today={today} /></Section>
    </div>
  );
}
