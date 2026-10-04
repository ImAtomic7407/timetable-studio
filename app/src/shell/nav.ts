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
    { route: "leave", label: "Leave", icon: "calendar" },
    { route: "myleave", label: "My leave", icon: "calendar" },
    { route: "substitutions", label: "Substitutions", icon: "swap" },
    { route: "messages", label: "Messages", icon: "bell" },
    { route: "reports", label: "Reports & print", icon: "print" },
  ]},
  { group: "Admin", items: [
    { route: "users", label: "Users & roles", icon: "users", needs: "users.manage" },
    { route: "audit", label: "Audit log", icon: "history", needs: "audit.view" },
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
    "rules", "conflicts", "variations", "attendance", "leave", "substitutions", "messages", "reports",
    "users", "audit", "logs", "settings",
  ],
  registrar: [
    "overview", "editor", "timetables",
    "teachers", "preferences", "eligibility",
    "streams", "sections", "subjects", "batch", "rooms",
    "rules", "conflicts", "variations", "attendance", "leave", "substitutions", "messages", "reports",
    "settings",
  ],
  teacher: ["myweek", "classes", "myleave", "reports", "settings"],
};

export const ROLE_HOME: Record<Role, Route> = {
  dev: "editor",
  registrar: "overview",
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

export const ROUTE_TITLES: Record<Route, { title: string; sub: string }> = {
  overview: { title: "Overview", sub: "What is live, and how healthy it is" },
  myweek: { title: "My week", sub: "Every class you are teaching" },
  classes: { title: "Class timetables", sub: "The published week, one class at a time" },
  editor: { title: "Timetable editor", sub: "The whole week, every section" },
  timetables: { title: "Saved timetables", sub: "Drafts, saved copies and what is live" },
  teachers: { title: "Teachers", sub: "Profiles, load caps and departments" },
  preferences: { title: "Teacher preferences", sub: "Availability and how each teacher likes to be scheduled" },
  eligibility: { title: "Who can teach what", sub: "Subject ↔ teacher eligibility" },
  streams: { title: "Streams", sub: "Programmes and who manages them" },
  sections: { title: "Sections", sub: "Batches inside each stream" },
  subjects: { title: "Subjects", sub: "The catalogue behind the grid" },
  batch: { title: "Per-class subjects", sub: "How many periods, which teacher and which room, class by class" },
  rooms: { title: "Rooms", sub: "Where classes can be placed" },
  rules: { title: "Rule manager", sub: "Which rules apply, how hard, and with what limits" },
  conflicts: { title: "Conflicts", sub: "Everything the rules object to right now" },
  variations: { title: "Try a different arrangement", sub: "Rearrange one part of the week and leave the rest alone" },
  attendance: { title: "Teacher attendance", sub: "Who is in today, and which classes need cover" },
  leave: { title: "Leave", sub: "Requests to answer, and who is away when" },
  myleave: { title: "My leave", sub: "Ask for leave and see the answer" },
  substitutions: { title: "Substitutions", sub: "Cover for absent teachers" },
  messages: { title: "Messages", sub: "Conversations with teachers" },
  reports: { title: "Reports & print", sub: "Section, teacher and room views for printing" },
  users: { title: "Users & roles", sub: "Accounts, permissions and password resets" },
  audit: { title: "Audit log", sub: "Who changed what" },
  logs: { title: "System log", sub: "Everything the server does, live" },
  settings: { title: "Settings", sub: "Appearance, the teaching day and your password" },
};
