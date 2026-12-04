import type { Route } from "../store/store";
import { NAV, type NavGroup, type NavItem } from "./nav";

/**
 * The office sidebar has two sides, switched at its head: building the timetable,
 * and running the college day to day. A page can sit on both (Overview, Teachers,
 * Reports & print); switching side then keeps it. Each side remembers the page it
 * was last on, so switching back lands where the person left off.
 *
 * Settings is on neither list: it is pinned under both.
 */
export type NavMode = "timetable" | "manage";

export const MODES: { mode: NavMode; label: string; icon: NavItem["icon"] }[] = [
  { mode: "timetable", label: "Timetable", icon: "grid" },
  { mode: "manage", label: "Management", icon: "people" },
];

const item = (route: Route): NavItem => {
  for (const g of NAV) for (const i of g.items) if (i.route === route) return i;
  throw new Error(`No sidebar entry for ${route}`);
};
const group = (name: string, routes: Route[]): NavGroup => ({ group: name, items: routes.map(item) });

export const MODE_NAV: Record<NavMode, NavGroup[]> = {
  timetable: [
    group("Timetable", ["overview", "editor", "timetables"]),
    group("Setup", ["teachers", "preferences", "eligibility", "streams", "sections", "subjects", "batch", "rooms"]),
    group("Rules", ["rules", "conflicts", "variations"]),
    group("Print", ["reports"]),
  ],
  manage: [
    group("Today", ["overview", "attendance", "records", "library", "leave", "substitutions", "messages"]),
    group("People", ["teachers", "students", "studentcodes"]),
    group("Teaching", ["material", "notices", "reports"]),
    group("Admin", ["users", "audit", "notifyctl", "wording", "logs"]),
  ],
};

export const PINNED: Route = "settings";

const routesOf = (mode: NavMode) => new Set(MODE_NAV[mode].flatMap((g) => g.items.map((i) => i.route)));
const ROUTES: Record<NavMode, Set<Route>> = { timetable: routesOf("timetable"), manage: routesOf("manage") };

export const onSide = (mode: NavMode, route: Route) => ROUTES[mode].has(route);

export type NavState = { mode: NavMode; last: Partial<Record<NavMode, Route>> };

/** A page was opened, from the sidebar or from anywhere else: follow it, and remember it. */
export function afterRoute(s: NavState, route: Route): NavState {
  if (route === PINNED) return s;
  const mode = onSide(s.mode, route) ? s.mode : (MODES.find((m) => onSide(m.mode, route))?.mode ?? s.mode);
  if (!onSide(mode, route)) return s;
  if (mode === s.mode && s.last[mode] === route) return s;
  return { mode, last: { ...s.last, [mode]: route } };
}

/**
 * Switch side. The page to open: the one last used on that side, if this person
 * may still open it; else the current page when it is on that side too; else the
 * side's first page this person may open.
 */
export function switchSide(s: NavState, mode: NavMode, current: Route, can: (r: Route) => boolean): { state: NavState; route: Route | null } {
  const remembered = s.last[mode];
  const route = remembered && can(remembered) ? remembered
    : onSide(mode, current) && can(current) ? current
    : MODE_NAV[mode].flatMap((g) => g.items.map((i) => i.route)).find(can) ?? null;
  return { state: { mode, last: route ? { ...s.last, [mode]: route } : s.last }, route };
}

/** Saved choice, read back safely: anything odd falls back to the side the current page is on. */
export function readSaved(raw: string | null, current: Route): NavState {
  const fallback: NavState = { mode: onSide("timetable", current) || current === PINNED ? "timetable" : "manage", last: {} };
  try {
    const v = JSON.parse(raw ?? "null") as Partial<NavState> | null;
    if (!v || (v.mode !== "timetable" && v.mode !== "manage")) return afterRoute(fallback, current);
    const last: NavState["last"] = {};
    for (const m of ["timetable", "manage"] as const) {
      const r = v.last?.[m];
      if (typeof r === "string" && onSide(m, r as Route)) last[m] = r as Route;
    }
    return afterRoute({ mode: v.mode, last }, current);
  } catch {
    return afterRoute(fallback, current);
  }
}
