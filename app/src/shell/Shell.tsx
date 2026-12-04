import { Activity, useEffect, useState, type ReactNode } from "react";
import { watchTables } from "./stackTables";
import { useStore, type Route } from "../store/store";
import { SetupSealed } from "./SetupSealed";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";
import { ThingCard } from "./ThingCard";
import { Toasts } from "../ui/Toasts";
import { useSide } from "../ui/Boot";
import { useScrollMemory } from "../ui/scrollMemory";
import { recent } from "../ui/places";
import { useBackHome } from "../native/back";
import { OverviewPage } from "../features/overview/OverviewPage";
import { MyWeekPage } from "../features/teacher/MyWeekPage";
import { ClassTimetablesPage } from "../features/teacher/ClassTimetablesPage";
import { EditorPage } from "../features/editor/EditorPage";
import { TimetablesPage } from "../features/timetables/TimetablesPage";
import { TeachersPage } from "../features/people/TeachersPage";
import { PreferencesPage } from "../features/people/PreferencesPage";
import { EligibilityPage } from "../features/people/EligibilityPage";
import { StreamsPage } from "../features/curriculum/StreamsPage";
import { SectionsPage } from "../features/curriculum/SectionsPage";
import { SubjectsPage } from "../features/curriculum/SubjectsPage";
import { BatchPage } from "../features/curriculum/BatchPage";
import { RoomsPage } from "../features/resources/RoomsPage";
import { RulesPage } from "../features/rules/RulesPage";
import { ConflictsPage } from "../features/rules/ConflictsPage";
import { VariationsPage } from "../features/variations/VariationsPage";
import { AttendancePage } from "../features/ops/AttendancePage";
import { LeavePage } from "../features/ops/LeavePage";
import { MyLeavePage } from "../features/teacher/MyLeavePage";
import { SubstitutionsPage } from "../features/ops/SubstitutionsPage";
import { MessagesPage } from "../features/ops/MessagesPage";
import { ReportsPage } from "../features/ops/ReportsPage";
import { UsersPage } from "../features/admin/UsersPage";
import { AuditPage } from "../features/admin/AuditPage";
import { StudyMaterialPage } from "../features/admin/StudyMaterialPage";
import { StudentsPage } from "../features/students/StudentsPage";
import { StudentCodesPage } from "../features/students/StudentCodesPage";
import { LogsPage } from "../features/admin/LogsPage";
import { RecordsPage } from "../features/records/RecordsPage";
import { WordingPage } from "../features/wording/WordingPage";
import { NotificationsPage } from "../features/notifications/NotificationsPage";
import { LibraryDesk } from "../features/library/LibraryDesk";
import { NoticeBoardPage } from "../features/notices/NoticeBoardPage";
import { SettingsPage } from "../features/admin/SettingsPage";

/** How many office pages are kept as they were left (filters, typed search, open rows) while hidden. */
const KEEP_PAGES = 6;

const PAGES: Record<Route, () => ReactNode> = {
  overview: () => <OverviewPage />, myweek: () => <MyWeekPage />, classes: () => <ClassTimetablesPage />,
  editor: () => <EditorPage />, timetables: () => <TimetablesPage />,
  teachers: () => <TeachersPage />, preferences: () => <PreferencesPage />, eligibility: () => <EligibilityPage />,
  streams: () => <StreamsPage />, sections: () => <SectionsPage />, subjects: () => <SubjectsPage />, batch: () => <BatchPage />,
  rooms: () => <RoomsPage />,
  rules: () => <RulesPage />, conflicts: () => <ConflictsPage />, variations: () => <VariationsPage />,
  attendance: () => <AttendancePage />, records: () => <RecordsPage />, leave: () => <LeavePage />, myleave: () => <MyLeavePage />,
  substitutions: () => <SubstitutionsPage />, messages: () => <MessagesPage />, reports: () => <ReportsPage />,
  users: () => <UsersPage />, students: () => <StudentsPage />, studentcodes: () => <StudentCodesPage />,
  material: () => <StudyMaterialPage />, notices: () => <NoticeBoardPage />, audit: () => <AuditPage />, wording: () => <WordingPage />, notifyctl: () => <NotificationsPage />, library: () => <LibraryDesk />,
  logs: () => <LogsPage />, settings: () => <SettingsPage />,
};

export function Shell() {
  const { route, home, goHome, allowedRoutes, sidebarMode, toggleSidebarWidth, toggleSidebarVisible, impersonating, stopImpersonating } = useStore();
  const scroll = useScrollMemory(route);
  const mainRef = scroll.box;
  useEffect(() => (mainRef.current ? watchTables(mainRef.current) : undefined), [mainRef]);

  // The phone's back button walks the trail of places first, then comes to the first page.
  useBackHome(route === home, goHome);

  /** The pages visited lately, newest first; they stay mounted (hidden) so coming back finds them as left. */
  const [alive, setAlive] = useState<Route[]>([route]);
  useEffect(() => setAlive((a) => recent(a, route, KEEP_PAGES)), [route]);
  const shown = (alive.includes(route) ? alive : [route, ...alive]).filter((r) => allowedRoutes.includes(r));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "[") toggleSidebarWidth();
      if (e.key === "\\") toggleSidebarVisible();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleSidebarWidth, toggleSidebarVisible]);

  useSide("office");

  return (
    <div className="shell" data-side={sidebarMode} data-ui-app="office" data-ui-place="shell">
      <Sidebar />
      {sidebarMode !== "hidden" && <button className="side-scrim" aria-label="Close menu" onClick={toggleSidebarVisible} />}
      <TopBar />
      <main className="main" data-ui-place={route} ref={mainRef} onScrollCapture={scroll.onScrollCapture}>
        {/* Remounts on every move so the thin gold line runs once per page change. */}
        <span className="route-bar" key={route} aria-hidden="true" />
        {impersonating && (
          <div className="impersonating">
            <strong>Viewing as {impersonating.name}</strong>
            <span className="muted">— you see exactly what they see, and every change is logged against you.</span>
            <button className="btn sm" style={{ marginLeft: "auto" }} onClick={stopImpersonating}>
              Back to my account
            </button>
          </div>
        )}
        <SetupSealed />
        {shown.map((r) => (
          <Activity key={r} mode={r === route ? "visible" : "hidden"}>{PAGES[r]()}</Activity>
        ))}
      </main>
      <ThingCard />
      <Toasts />
    </div>
  );
}
