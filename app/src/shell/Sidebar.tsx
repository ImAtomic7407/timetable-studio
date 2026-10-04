import { PHONE, useStore } from "../store/store";
import { Icon } from "../ui/Icon";
import { NAV, ROLE_ROUTES, groupLabel, navLabel } from "./nav";
import { roleLabel } from "../domain/auth";

export function Sidebar() {
  const {
    route, setRoute, sidebarMode, setSidebarMode, toggleSidebarWidth, effectiveUser, violations, permitted, signOut,
  } = useStore();

  // A role only ever sees its own destinations; permissions then trim further.
  const allowed = new Set(ROLE_ROUTES[effectiveUser?.role ?? "teacher"]);

  const hard = violations.filter((v) => v.severity === "hard").length;
  const rail = sidebarMode === "rail";
  const initials = (effectiveUser?.name ?? "?")
    .split(" ").filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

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

      <nav className="nav scroll">
        {NAV.map((g) => {
          const items = g.items.filter((i) => allowed.has(i.route) && (!i.needs || permitted(i.needs)));
          if (items.length === 0) return null;
          return (
            <div key={g.group}>
              <div className="nav-group">{rail ? "" : groupLabel(effectiveUser?.role, g.group)}</div>
              {items.map((i) => (
                <button
                  key={i.route}
                  className="nav-item"
                  aria-current={route === i.route}
                  onClick={() => { setRoute(i.route); if (matchMedia(PHONE).matches) setSidebarMode("hidden"); }}
                  title={rail ? navLabel(effectiveUser?.role, i.route, i.label) : undefined}
                >
                  <span className="nav-ico"><Icon name={i.icon} /></span>
                  <span className="nav-text">{navLabel(effectiveUser?.role, i.route, i.label)}</span>
                  {i.route === "conflicts" && hard > 0 && <span className="nav-badge">{hard}</span>}
                </button>
              ))}
            </div>
          );
        })}
      </nav>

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
