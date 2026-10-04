import { useEffect } from "react";
import { useStore } from "../store/store";
import { SetupSealed } from "./SetupSealed";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";
import { Toasts } from "../ui/Toasts";
import { useSide } from "../ui/Boot";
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
import { LogsPage } from "../features/admin/LogsPage";
import { SettingsPage } from "../features/admin/SettingsPage";

export function Shell() {
  const { route, sidebarMode, toggleSidebarWidth, toggleSidebarVisible, impersonating, stopImpersonating } = useStore();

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

  const page = {
    overview: <OverviewPage />, myweek: <MyWeekPage />, classes: <ClassTimetablesPage />,
    editor: <EditorPage />, timetables: <TimetablesPage />,
    teachers: <TeachersPage />, preferences: <PreferencesPage />, eligibility: <EligibilityPage />,
    streams: <StreamsPage />, sections: <SectionsPage />, subjects: <SubjectsPage />, batch: <BatchPage />,
    rooms: <RoomsPage />,
    rules: <RulesPage />, conflicts: <ConflictsPage />, variations: <VariationsPage />,
    attendance: <AttendancePage />, leave: <LeavePage />, myleave: <MyLeavePage />, substitutions: <SubstitutionsPage />, messages: <MessagesPage />, reports: <ReportsPage />,
    users: <UsersPage />, audit: <AuditPage />, logs: <LogsPage />, settings: <SettingsPage />,
  }[route];

  return (
    <div className="shell" data-side={sidebarMode}>
      <Sidebar />
      {sidebarMode !== "hidden" && <button className="side-scrim" aria-label="Close menu" onClick={toggleSidebarVisible} />}
      <TopBar />
      <main className="main">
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
        {page}
      </main>
      <Toasts />
    </div>
  );
}
