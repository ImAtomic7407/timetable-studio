// What the office search box can open. Pure: the store hands in what this sign-in may see,
// and only that is listed (a page the role cannot open is never offered).
import type { Route } from "../store/store";
import type { Hit } from "../ui/search";
import { NAV } from "./nav";

/** Other words people use when they look for a page. */
export const PAGE_WORDS: Partial<Record<Route, string[]>> = {
  overview: ["home", "dashboard", "start"],
  myweek: ["my timetable", "my classes"],
  classes: ["class timetable", "section timetable", "classroom", "week"],
  editor: ["edit timetable", "change timetable", "grid"],
  timetables: ["drafts", "publish", "copy timetable"],
  teachers: ["staff", "faculty", "lecturers"],
  students: ["student list", "pupils", "roll no", "admission", "profile", "contacts"],
  studentcodes: ["qr", "card", "id card", "print cards"],
  preferences: ["free periods", "wishes", "days off"],
  eligibility: ["who teaches", "assign teacher"],
  streams: ["bca", "programme", "course"],
  sections: ["classroom", "class", "batch", "division"],
  subjects: ["papers", "courses"],
  batch: ["class subjects", "electives"],
  rooms: ["classroom", "lab", "hall"],
  rules: ["weights", "constraints"],
  conflicts: ["clashes", "problems", "double booked"],
  variations: ["rearrange", "another arrangement"],
  attendance: ["present", "absent", "marked in", "desk", "scan"],
  records: ["register", "excel", "attendance percent", "export"],
  leave: ["holiday", "off", "absence"],
  myleave: ["apply leave", "holiday"],
  substitutions: ["cover", "stand in", "replacement"],
  messages: ["chat", "inbox"],
  material: ["notes", "files", "uploads"],
  notices: ["announcement", "notice", "information request", "ask students"],
  reports: ["print", "pdf", "export"],
  users: ["accounts", "roles", "password", "permissions", "sign in", "view as"],
  audit: ["history", "undo", "changes"],
  notifyctl: ["alerts", "bell", "switch off", "notifications"],
  library: ["library hours", "scan in", "scan out", "desk", "reading room"],
  wording: ["text", "labels", "rewrite", "hide", "subtitle"],
  logs: ["errors", "server log"],
  settings: ["preferences", "college details"],
};

export type OfficeData = {
  routes: readonly Route[];
  label: (route: Route, fallback: string) => string;
  teachers: { id: string; name: string; department?: string }[];
  sections: { id: string; name: string; program?: string; year?: number }[];
  rooms: { id: string; name: string; kind?: string }[];
  subjects: { id: string; name: string; code?: string }[];
};

/** Pages first (they are the suggestions when nothing is typed), then teachers, classes, rooms, subjects. */
export function officeItems(d: OfficeData): Hit[] {
  const can = (r: Route) => d.routes.includes(r);
  const pages: Hit[] = NAV.flatMap((g) => g.items)
    .filter((it) => can(it.route))
    .map((it) => ({ id: `page:${it.route}`, label: d.label(it.route, it.label), group: "Pages", words: PAGE_WORDS[it.route] }));
  const teachers: Hit[] = can("teachers")
    ? d.teachers.map((t) => ({ id: `teacher:${t.id}`, label: t.name, sub: t.department || "Teacher", group: "Teachers", words: ["teacher"] }))
    : [];
  const classRoute = can("classes") ? "classes" : can("sections") ? "sections" : null;
  const sections: Hit[] = classRoute
    ? d.sections.map((s) => ({ id: `class:${s.id}`, label: s.name, sub: classRoute === "classes" ? "Class timetable" : "Section", group: "Classes",
        words: ["class", "section", "classroom", ...(s.program ? [s.program] : [])] }))
    : [];
  const rooms: Hit[] = can("rooms")
    ? d.rooms.map((r) => ({ id: `room:${r.id}`, label: r.name, sub: r.kind === "lab" ? "Lab" : r.kind === "hall" ? "Hall" : "Room", group: "Rooms", words: ["room", "classroom"] }))
    : [];
  const subjects: Hit[] = can("subjects")
    ? d.subjects.map((s) => ({ id: `subject:${s.id}`, label: s.name, sub: s.code, group: "Subjects", words: ["subject", "paper"] }))
    : [];
  return [...pages, ...teachers, ...sections, ...rooms, ...subjects];
}

/** A student found by the server, as a search row. */
export const studentHit = (s: { id: string; name: string; rollNo: string; className: string | null }): Hit =>
  ({ id: `student:${s.id}`, label: s.name, sub: [s.rollNo, s.className].filter(Boolean).join(" · "), group: "Students" });

export type Opens =
  | { kind: "page"; route: Route; focus?: Record<string, string> }
  | { kind: "thing"; thing: { kind: "student" | "teacher"; id: string } };

/** Where a picked row goes. Unknown rows go nowhere (null). */
export function opensFor(id: string, routes: readonly Route[]): Opens | null {
  const at = id.indexOf(":");
  const kind = id.slice(0, at), key = id.slice(at + 1);
  if (!key) return null;
  const can = (r: Route) => routes.includes(r);
  switch (kind) {
    case "page": return can(key as Route) ? { kind: "page", route: key as Route } : null;
    case "teacher": return can("teachers") ? { kind: "thing", thing: { kind: "teacher", id: key } } : null;
    case "student": return can("students") ? { kind: "thing", thing: { kind: "student", id: key } } : null;
    case "class": return can("classes") ? { kind: "page", route: "classes", focus: { section: key } }
      : can("sections") ? { kind: "page", route: "sections" } : null;
    case "room": return can("rooms") ? { kind: "page", route: "rooms" } : null;
    case "subject": return can("subjects") ? { kind: "page", route: "subjects" } : null;
    default: return null;
  }
}
