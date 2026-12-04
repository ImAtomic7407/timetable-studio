import type { Route } from "../store/store";

/**
 * Which tabs a role opens, and whether it may change things there, written in
 * the server's permission names. The role builder on Users & roles reads and
 * writes a role through this table; the sidebar shows a server sign-in the tabs
 * it lists. There is no second copy of "who sees what" anywhere.
 *
 * An area whose tabs share one "see" permission (all setup pages read through
 * `setup.read`) is switched on or off as a whole; each tab inside it is then
 * "view only" or "can edit". A tab with its own permission is an area of one.
 */

export type Level = "none" | "view" | "edit";

/** A finer power. Offered at "can edit", or already at "view only" when `fromView` (seeing phone numbers needs no editing). */
export type Extra = { key: string; label: string; fromView?: boolean };

export type TabDef = {
  /** What the row is called in the role builder. */
  label: string;
  routes: Route[];
  /** Added on top of the area's own keys for "can edit". Empty: the tab only shows things. */
  edit: string[];
  /** Finer powers, offered at "can edit" (or from "view only", see `Extra`). */
  extras?: Extra[];
  /** The tab opens only when these are held too (a finer power of the area). */
  needs?: string[];
};

export type AreaDef = {
  id: string;
  label: string;
  /** Held = the area's tabs are open. Empty: a tab is open only at "can edit" (there is nothing to only look at). */
  view: string[];
  tabs: TabDef[];
};

export const AREAS: AreaDef[] = [
  {
    id: "timetable", label: "Timetable", view: ["timetable.read"],
    tabs: [
      { label: "Overview, Reports & print", routes: ["overview", "reports"], edit: [] },
      { label: "Editor, Try a different arrangement", routes: ["editor", "variations"], edit: ["grid.edit", "grid.lock"] },
      { label: "Saved timetables", routes: ["timetables"], edit: ["timetable.manage"],
        extras: [{ key: "timetable.publish", label: "Can publish a timetable to everyone" }] },
      { label: "Rule manager, Conflicts", routes: ["rules", "conflicts"], edit: ["rules.manage"] },
    ],
  },
  {
    id: "setup", label: "College setup", view: ["setup.read"],
    tabs: [
      { label: "Teachers, preferences, who teaches what", routes: ["teachers", "preferences", "eligibility"], edit: ["teachers.write"] },
      { label: "Streams", routes: ["streams"], edit: ["streams.write"] },
      { label: "Sections", routes: ["sections"], edit: ["sections.write"] },
      { label: "Subjects, Per-class subjects", routes: ["subjects", "batch"], edit: ["subjects.write"] },
      { label: "Rooms", routes: ["rooms"], edit: ["rooms.write"] },
    ],
  },
  {
    id: "students", label: "Students", view: ["students.read"],
    tabs: [
      { label: "Students", routes: ["students"], edit: ["students.manage"],
        extras: [
          { key: "students.contacts", fromView: true, label: "Can see phone numbers, address and blood group" },
          { key: "students.accounts", fromView: true, label: "Can give sign-in cards and reset passwords" },
          { key: "students.memberships", fromView: true, label: "Can answer club requests" },
          { key: "library.hours", fromView: true, label: "Can give library hours" },
          { key: "students.settings", label: "Can change student fields and clubs" },
        ] },
      // The codes are signed and work like a card: only those who give out cards see them.
      { label: "Student QR codes", routes: ["studentcodes"], edit: [], needs: ["students.accounts"] },
    ],
  },
  {
    id: "attendance", label: "Teacher attendance", view: [],
    tabs: [
      { label: "Teacher attendance, Substitutions, Messages", routes: ["attendance", "substitutions", "messages"], edit: ["attendance.mark"],
        extras: [
          { key: "face.enrol", label: "Can register teachers' faces" },
          { key: "face.manage", label: "Can add face attendance computers" },
        ] },
    ],
  },
  // Scanning students in and out, cancelling a visit, setting a day's total. Giving hours is on Students.
  { id: "library", label: "Library", view: [], tabs: [{ label: "Library desk", routes: ["library"], edit: ["library.desk"] }] },
  // Read only: every teacher's arrival and every class register, to save as Excel or print.
  { id: "records", label: "Attendance records", view: ["attendance.records"], tabs: [{ label: "Attendance records", routes: ["records"], edit: [] }] },
  { id: "leave", label: "Leave", view: [], tabs: [{ label: "Leave", routes: ["leave"], edit: ["leave.approve"] }] },
  { id: "material", label: "Study material", view: ["material.view"], tabs: [{ label: "Study material", routes: ["material"], edit: [] }] },
  // Posting is all there is to do here, so the tab opens only with the power to post.
  { id: "notices", label: "Notice board", view: [], tabs: [{ label: "Notice board", routes: ["notices"], edit: ["notices.manage"] }] },
  {
    id: "users", label: "Users & roles", view: [],
    tabs: [
      { label: "Users & roles", routes: ["users"], edit: ["users.manage"],
        extras: [
          { key: "roles.manage", label: "Can make roles and change what they open" },
          { key: "impersonate", label: "Can view the system as someone else" },
        ] },
    ],
  },
  { id: "audit", label: "Audit log", view: ["audit.read"], tabs: [{ label: "Audit log", routes: ["audit"], edit: [] }] },
  { id: "notifyctl", label: "Notifications", view: [], tabs: [{ label: "Choose which notifications the college sends", routes: ["notifyctl"], edit: ["notifications.manage"] }] },
  { id: "wording", label: "Words on screens", view: [], tabs: [{ label: "Words on screens", routes: ["wording"], edit: ["ui.text"] }] },
];

/** A person's own pages, not a tab of the college: by having a teacher record, or the own-use powers. */
export const OWN: Extra[] = [
  { key: "leave.request", label: "Ask for leave for themselves" },
  { key: "material.manage", label: "Share study material with their classes" },
  { key: "homework.post", label: "Set homework and post notices for their classes" },
  { key: "doubts.answer", label: "Answer their students' doubts" },
];

const holds = (keys: Iterable<string>, need: string[]) => {
  const set = new Set(keys);
  return need.every((k) => set.has(k));
};

/** Is the area open at all? */
export function areaOn(area: AreaDef, keys: string[]): boolean {
  return area.view.length ? holds(keys, area.view) : area.tabs.some((t) => tabLevel(area, t, keys) !== "none");
}

export function tabLevel(area: AreaDef, tab: TabDef, keys: string[]): Level {
  const open = area.view.length ? holds(keys, area.view) : tab.edit.length > 0 && holds(keys, tab.edit);
  if (!open) return "none";
  return tab.edit.length && holds(keys, tab.edit) ? "edit" : "view";
}

/** The levels that mean something for this tab, in order. */
export function levelsOf(area: AreaDef, tab: TabDef): Level[] {
  if (!area.view.length) return ["none", "edit"];
  return tab.edit.length ? ["none", "view", "edit"] : ["none", "view"];
}

const without = (keys: string[], drop: string[]) => keys.filter((k) => !drop.includes(k));
const plus = (keys: string[], add: string[]) => [...new Set([...keys, ...add])];
const tabKeys = (t: TabDef) => [...t.edit, ...(t.extras ?? []).map((e) => e.key)];
/** What "view only" takes away: editing, and the extras that come with it. */
const editKeys = (t: TabDef) => [...t.edit, ...(t.extras ?? []).filter((e) => !e.fromView).map((e) => e.key)];

/** The extras worth showing at this level. */
export function extrasAt(tab: TabDef, level: Level): Extra[] {
  if (level === "none") return [];
  return (tab.extras ?? []).filter((e) => level === "edit" || e.fromView);
}

/**
 * The role's permissions with one tab set to a level. Turning a tab of a shared
 * area to "none" closes the whole area, since its tabs open on the same key;
 * the role builder says so next to the area's switch.
 */
export function setTabLevel(keys: string[], area: AreaDef, tab: TabDef, level: Level): string[] {
  if (level === "none") {
    return area.view.length ? setAreaOn(keys, area, false) : without(keys, tabKeys(tab));
  }
  const open = plus(keys, area.view);
  return level === "edit" ? plus(open, tab.edit) : without(open, editKeys(tab));
}

export function setAreaOn(keys: string[], area: AreaDef, on: boolean): string[] {
  if (on) return plus(keys, area.view);
  return without(keys, [...area.view, ...area.tabs.flatMap(tabKeys)]);
}

export function setExtra(keys: string[], key: string, on: boolean): string[] {
  return on ? plus(keys, [key]) : without(keys, [key]);
}

/**
 * The tabs a server sign-in opens. Settings is everyone's; a teacher's own
 * week, class timetables and printing come with their teacher record; the
 * system log only with its own key (the developer's alone).
 */
export function routesFor(keys: string[], opts: { teacher: boolean }): Route[] {
  const out = new Set<Route>();
  if (opts.teacher) for (const r of ["myweek", "classes", "reports"] as Route[]) out.add(r);
  // Leave is asked for by a teacher, for themselves.
  if (opts.teacher && keys.includes("leave.request")) out.add("myleave");
  for (const area of AREAS) {
    for (const tab of area.tabs) {
      if (tab.needs && !tab.needs.every((k) => keys.includes(k))) continue;
      if (tabLevel(area, tab, keys) !== "none") for (const r of tab.routes) out.add(r);
    }
  }
  if (keys.includes("logs.read")) out.add("logs");
  out.add("settings");
  return ORDER.filter((r) => out.has(r));
}

/** Sidebar order, so the first open tab is a sensible home. */
const ORDER: Route[] = [
  "overview", "myweek", "classes", "editor", "timetables",
  "teachers", "students", "studentcodes", "preferences", "eligibility",
  "streams", "sections", "subjects", "batch", "rooms",
  "rules", "conflicts", "variations",
  "attendance", "records", "leave", "myleave", "substitutions", "messages", "material", "notices", "library", "reports",
  "users", "audit", "notifyctl", "wording", "logs", "settings",
];
