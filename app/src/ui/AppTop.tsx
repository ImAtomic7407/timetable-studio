import { useEffect, useRef, useState, type ReactNode } from "react";
import "./appTop.css";
import { useStore } from "../store/store";
import { useBackClose } from "../native/back";
import { CollegeName, Crest, Icon, S_ICONS } from "../features/studentApp/parts";
import { initials } from "../features/studentApp/portal";

/**
 * The top bar of the student and the teacher app, one design for both: the college crest
 * and name (tucked to "DMU" once the page scrolls), the light/dark switch and the
 * person's own menu. `locked` is for "View as": no switch and no menu, as it is not your account.
 */
export function AppTop({ name, role, detail, tucked, locked, bell }: {
  name: string;
  /** The line under the college name, e.g. "Student · BCA" or "Teacher". */
  role: string;
  /** The line under the person's name in their menu. */
  detail?: ReactNode;
  tucked: boolean;
  locked?: boolean;
  /** The notification bell, when the app has one (the student app). */
  bell?: ReactNode;
}) {
  const { signOut, theme, setThemePref } = useStore();
  const [menu, setMenu] = useState(false);
  const me = useRef<HTMLDivElement>(null);
  useBackClose(menu, () => setMenu(false));
  useEffect(() => {
    if (!menu) return;
    const away = (e: PointerEvent) => { if (!me.current?.contains(e.target as Node)) setMenu(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setMenu(false); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [menu]);
  return (
    <header className={`s-top${tucked ? " tucked" : ""}`}>
      <span className="s-band" aria-hidden="true" />
      <Crest />
      <div className="s-brand"><CollegeName compact={tucked} /><small>{role}</small></div>
      <span className="s-grow" />
      {bell}
      {!locked && (
        <button type="button" className="s-icon-btn" aria-label={theme === "dark" ? "Use the light look" : "Use the dark look"}
          onClick={() => void setThemePref(theme === "dark" ? "light" : "dark")}>
          <Icon d={theme === "dark" ? S_ICONS.sun : S_ICONS.moon} />
        </button>
      )}
      <div className="s-me" ref={me}>
        <button type="button" className="s-avatar" aria-expanded={menu} aria-haspopup="menu" aria-label={`${name}: account`}
          onClick={() => setMenu(!menu)} disabled={locked}>
          {initials(name) || "·"}
        </button>
        {menu && !locked && (
          <div className="s-menu" role="menu">
            <p><b>{name}</b>{detail && <small>{detail}</small>}</p>
            <button type="button" role="menuitem" onClick={() => { setMenu(false); signOut(); }}><Icon d={S_ICONS.out} />Sign out</button>
          </div>
        )}
      </div>
    </header>
  );
}
