import { useEffect, useRef, useState } from "react";
import { PHONE, useStore, type Route } from "../store/store";
import { Icon } from "../ui/Icon";
import { NAV, ROLE_ROUTES, groupLabel, navLabel, type NavGroup, type NavItem } from "./nav";
import { MODES, MODE_NAV, PINNED, afterRoute, readSaved, switchSide, type NavMode, type NavState } from "./navMode";
import { roleLabel } from "../domain/auth";

export function Sidebar() {
  const {
    route, setRoute, sidebarMode, setSidebarMode, toggleSidebarWidth, effectiveUser, violations, permitted, signOut,
  } = useStore();

  // A role only ever sees its own destinations; permissions then trim further.
  const role = effectiveUser?.role ?? "teacher";
  const allowed = new Set(ROLE_ROUTES[role]);
  const can = (r: Route) => {
    const i = NAV.flatMap((g) => g.items).find((x) => x.route === r);
    return allowed.has(r) && !!i && (!i.needs || permitted(i.needs));
  };

  // Teachers have a handful of pages: one list, no sides.
  const sided = role !== "teacher";
  const side = useSide(effectiveUser?.username ?? "", route, sided);

  const hard = violations.filter((v) => v.severity === "hard").length;
  const rail = sidebarMode === "rail";
  const initials = (effectiveUser?.name ?? "?")
    .split(" ").filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

  const open = (r: Route) => { setRoute(r); if (matchMedia(PHONE).matches) setSidebarMode("hidden"); };

  const navItem = (i: NavItem) => (
    <button
      key={i.route}
      className="nav-item"
      aria-current={route === i.route}
      onClick={() => open(i.route)}
      title={rail ? navLabel(role, i.route, i.label) : undefined}
    >
      <span className="nav-ico"><Icon name={i.icon} /></span>
      <span className="nav-text">{navLabel(role, i.route, i.label)}</span>
      {i.route === "conflicts" && hard > 0 && <span className="nav-badge">{hard}</span>}
    </button>
  );

  const groups = (list: NavGroup[]) => list.map((g) => {
    const items = g.items.filter((i) => can(i.route) && (!sided || i.route !== PINNED));
    if (items.length === 0) return null;
    return (
      <div key={g.group}>
        <div className="nav-group">{rail ? "" : groupLabel(role, g.group)}</div>
        {items.map(navItem)}
      </div>
    );
  });

  const pinned = NAV.flatMap((g) => g.items).find((i) => i.route === PINNED);

  return (
    <aside className="side">
      <div className="side-head">
        <span className="crest">T</span>
        <span className="wordmark">
          Timetable<small>Studio</small>
        </span>
        <button
          className="icon-btn"
          style={{ marginLeft: "auto" }}
          onClick={toggleSidebarWidth}
          title={rail ? "Widen the sidebar  [" : "Narrow to icons  ["}
          aria-label={rail ? "Widen the sidebar" : "Narrow the sidebar"}
        >
          <Icon name={rail ? "expand" : "collapse"} />
        </button>
      </div>

      {sided && (
        <div className="side-switch" data-mode={side.mode} role="group" aria-label="Sidebar pages">
          <span className="side-switch-thumb" aria-hidden />
          {MODES.map((m) => (
            <button
              key={m.mode}
              aria-pressed={side.mode === m.mode}
              onClick={() => { const r = side.switchTo(m.mode, route, can); if (r && r !== route) setRoute(r); }}
              title={rail ? m.label : undefined}
              aria-label={m.label}
            >
              <Icon name={m.icon} />
              <span>{m.label}</span>
            </button>
          ))}
        </div>
      )}

      <nav className="nav scroll" aria-label={sided ? MODES.find((m) => m.mode === side.mode)?.label : undefined}>
        {sided
          ? <div key={side.mode} className="nav-list" data-from={side.from ?? undefined}>{groups(MODE_NAV[side.mode])}</div>
          : groups(NAV)}
      </nav>

      {sided && pinned && can(PINNED) && <div className="side-pin">{navItem(pinned)}</div>}

      <div className="side-foot">
        <span className="avatar">{initials}</span>
        <span className="who">
          <b>{effectiveUser?.name}</b>
          <span>{effectiveUser ? roleLabel[effectiveUser.role] : ""}</span>
        </span>
        <button className="icon-btn" onClick={signOut} title="Sign out" aria-label="Sign out">
          <Icon name="logout" />
        </button>
      </div>
    </aside>
  );
}

const ORDER: NavMode[] = MODES.map((m) => m.mode);
const storeKey = (user: string) => `tts.sidebar.${user}`;

/**
 * Which side the sidebar is on, per person (stepping into someone's view gives
 * theirs). `from` says which way the list should slide in after a switch; it is
 * null on first paint so nothing moves when the page loads.
 */
function useSide(user: string, route: Route, enabled: boolean) {
  const [state, setState] = useState<NavState & { from: "left" | "right" | null; user: string }>(() => fresh(user, route));
  const seen = useRef(state.user);

  if (seen.current !== user) {
    seen.current = user;
    setState(fresh(user, route));
  }

  // Follow pages opened from anywhere: a link on Overview, a toast, the bell.
  useEffect(() => {
    if (!enabled) return;
    setState((s) => {
      const n = afterRoute(s, route);
      return n === s ? s : { ...n, user: s.user, from: n.mode === s.mode ? s.from : dir(s.mode, n.mode) };
    });
  }, [route, enabled]);

  useEffect(() => {
    if (!enabled || !state.user) return;
    try { localStorage.setItem(storeKey(state.user), JSON.stringify({ mode: state.mode, last: state.last })); } catch { /* private window */ }
  }, [state.mode, state.last, state.user, enabled]);

  return {
    mode: state.mode,
    from: state.from,
    switchTo(mode: NavMode, current: Route, can: (r: Route) => boolean): Route | null {
      if (mode === state.mode) return null;
      const { state: n, route: r } = switchSide(state, mode, current, can);
      setState({ ...n, user: state.user, from: dir(state.mode, mode) });
      return r;
    },
  };
}

function fresh(user: string, route: Route) {
  let raw: string | null = null;
  try { raw = user ? localStorage.getItem(storeKey(user)) : null; } catch { /* private window */ }
  return { ...readSaved(raw, route), from: null, user };
}

const dir = (from: NavMode, to: NavMode) => (ORDER.indexOf(to) > ORDER.indexOf(from) ? "right" : "left");
