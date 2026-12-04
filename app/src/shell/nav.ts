import type { IconName } from "../ui/Icon";
import type { Route } from "../store/store";
import type { Permission, Role } from "../domain/types";

export type NavItem = { route: Route; label: string; icon: IconName; needs?: Permission };
export type NavGroup = { group: string; items: NavItem[] };

export const NAV: NavGroup[] = [
  { group: "Timetable", items: [
    { route: "overview", label: "Overview", icon: "layers" },
    { route: "myweek", label: "My week", icon: "grid" },
    { route: "classes", label: "Class timetables", icon: "sections" },
    { route: "editor", label: "Editor", icon: "grid" },
    { route: "timetables", label: "Saved timetables", icon: "layers" },
  ]},
  { group: "People", items: [
    { route: "teachers", label: "Teachers", icon: "people" },
    { route: "students", label: "Students", icon: "school", needs: "students.view" },
    { route: "studentcodes", label: "Student QR codes", icon: "scan", needs: "students.view" },
    { route: "preferences", label: "Teacher preferences", icon: "sliders" },
    { route: "eligibility", label: "Who can teach what", icon: "link" },
  ]},
  { group: "Curriculum", items: [
    { route: "streams", label: "Streams", icon: "stream" },
    { route: "sections", label: "Sections", icon: "sections" },
    { route: "subjects", label: "Subjects", icon: "book" },
    { route: "batch", label: "Per-class subjects", icon: "tune" },
  ]},
  { group: "Resources", items: [
    { route: "rooms", label: "Rooms", icon: "door" },
  ]},
  { group: "Rules", items: [
    { route: "rules", label: "Rule manager", icon: "rules" },
    { route: "conflicts", label: "Conflicts", icon: "alert" },
    { route: "variations", label: "Try a different arrangement", icon: "swap" },
  ]},
  { group: "Operations", items: [
    { route: "attendance", label: "Teacher attendance", icon: "scan" },
    { route: "records", label: "Attendance records", icon: "clipboard-check" },
    { route: "leave", label: "Leave", icon: "calendar" },
    { route: "myleave", label: "My leave", icon: "calendar" },
    { route: "substitutions", label: "Substitutions", icon: "swap" },
    { route: "messages", label: "Messages", icon: "message" },
    { route: "material", label: "Study material", icon: "book", needs: "material.view" },
    { route: "notices", label: "Notice board", icon: "speakerphone" },
    { route: "library", label: "Library desk", icon: "library" },
    { route: "reports", label: "Reports & print", icon: "print" },
  ]},
  { group: "Admin", items: [
    { route: "users", label: "Users & roles", icon: "id-badge", needs: "users.manage" },
    { route: "audit", label: "Audit log", icon: "history", needs: "audit.view" },
    { route: "notifyctl", label: "Notifications", icon: "bell" },
    { route: "wording", label: "Words", icon: "typography" },
    { route: "logs", label: "System log", icon: "eye", needs: "logs.view" },
    { route: "settings", label: "Settings", icon: "cog" },
  ]},
];

/** Pages that edit the setup a timetable is generated from. */
export const CONFIG_ROUTES: Route[] = [
  "teachers", "preferences", "eligibility",
  "streams", "sections", "subjects", "batch", "rooms", "rules",
];

/**
 * What each role is even shown. This is the only thing that separates the
 * registrar from the teacher — neither of them holds a single permission, so
 * the difference between them is entirely which destinations exist.
 *
 * The registrar reaches every setup page because he is the one who has to answer
 * questions about them; every one of those pages renders read-only for him,
 * because `permitted()` gates the inputs and his matrix is empty.
 */
export const ROLE_ROUTES: Record<Role, Route[]> = {
  dev: [
    "overview", "editor", "timetables",
    "teachers", "preferences", "eligibility",
    "streams", "sections", "subjects", "batch", "rooms",
    "students", "studentcodes", "rules", "conflicts", "variations", "attendance", "records", "leave", "substitutions", "messages", "material", "notices", "library", "reports",
    "users", "audit", "notifyctl", "wording", "logs", "settings",
  ],
  registrar: [
    "overview", "editor", "timetables",
    "teachers", "preferences", "eligibility",
    "streams", "sections", "subjects", "batch", "rooms",
    "students", "studentcodes", "rules", "conflicts", "variations", "attendance", "records", "leave", "substitutions", "messages", "material", "notices", "reports",
    "settings",
  ],
  teacher: ["myweek", "classes", "myleave", "reports", "settings"],
};

export const ROLE_HOME: Record<Role, Route> = {
  dev: "editor",
  registrar: "editor",
  teacher: "myweek",
};

/**
 * The registrar is not building the system, so his sidebar says what a reader
 * would call each page rather than what the builder calls it.
 */
export const ROLE_LABELS: Partial<Record<Role, Partial<Record<Route, string>>>> = {
  registrar: {
    editor: "Timetable",
    timetables: "Versions",
    preferences: "Availability",
    eligibility: "Who teaches what",
    sections: "Classes",
    rules: "Rules",
    conflicts: "Clashes",
    variations: "Other arrangements",
    settings: "My account",
  },
  teacher: {
    reports: "Print",
    settings: "My account",
  },
};

/**
 * Group headings, same idea as the labels: "Admin" means nothing to a teacher
 * whose only entry under it is their own account.
 */
export const ROLE_GROUPS: Partial<Record<Role, Partial<Record<string, string>>>> = {
  registrar: { Admin: "Account" },
  teacher: { Timetable: "Your timetable", Operations: "Leave & print", Admin: "Account" },
};

export const groupLabel = (role: Role | undefined, group: string) =>
  (role && ROLE_GROUPS[role]?.[group]) || group;

export const navLabel = (role: Role | undefined, route: Route, fallback: string) =>
  (role && ROLE_LABELS[role]?.[route]) || fallback;

export const ROUTE_TITLES: Record<Route, { title: string }> = {
  overview: { title: "Overview" },
  myweek: { title: "My week" },
  classes: { title: "Class timetables" },
  editor: { title: "Timetable editor" },
  timetables: { title: "Saved timetables" },
  teachers: { title: "Teachers" },
  preferences: { title: "Teacher preferences" },
  eligibility: { title: "Who can teach what" },
  streams: { title: "Streams" },
  sections: { title: "Sections" },
  subjects: { title: "Subjects" },
  batch: { title: "Per-class subjects" },
  rooms: { title: "Rooms" },
  rules: { title: "Rule manager" },
  conflicts: { title: "Conflicts" },
  variations: { title: "Try a different arrangement" },
  attendance: { title: "Teacher attendance" },
  records: { title: "Attendance records" },
  leave: { title: "Leave" },
  myleave: { title: "My leave" },
  substitutions: { title: "Substitutions" },
  messages: { title: "Messages" },
  reports: { title: "Reports & print" },
  users: { title: "Users & roles" },
  students: { title: "Students" },
  studentcodes: { title: "Student QR codes" },
  material: { title: "Study material" },
  notices: { title: "Notice board" },
  audit: { title: "Audit log" },
  notifyctl: { title: "Notifications" },
  library: { title: "Library desk" },
  wording: { title: "Words" },
  logs: { title: "System log" },
  settings: { title: "Settings" },
};
