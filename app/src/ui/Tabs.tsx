import type { KeyboardEvent, ReactNode } from "react";

/** The ids that tie a tab to its panel, so a screen reader hears "tab 1 of 2" and the panel's name. */
export const tabIds = (id: string, key: string) => ({ tab: `${id}-tab-${key}`, panel: `${id}-panel-${key}` });

/**
 * A strip of tabs. Only the chosen tab is in the tab order; the arrow keys,
 * Home and End move between them, as on any tab strip. The caller draws the
 * panel with `role="tabpanel"` and the ids from `tabIds`.
 */
export function Tabs<K extends string>({ id, label, tabs, value, onChange }: {
  id: string;
  label: string;
  tabs: { key: K; text: ReactNode }[];
  value: K;
  onChange: (key: K) => void;
}) {
  const move = (e: KeyboardEvent<HTMLButtonElement>, at: number) => {
    const last = tabs.length - 1;
    const to = e.key === "ArrowRight" ? (at + 1) % tabs.length
      : e.key === "ArrowLeft" ? (at - 1 + tabs.length) % tabs.length
      : e.key === "Home" ? 0
      : e.key === "End" ? last : -1;
    if (to < 0) return;
    e.preventDefault();
    onChange(tabs[to].key);
    document.getElementById(tabIds(id, tabs[to].key).tab)?.focus();
  };
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {tabs.map((t, i) => {
        const ids = tabIds(id, t.key);
        const on = t.key === value;
        return (
          <button key={t.key} id={ids.tab} type="button" role="tab" className="tab" aria-selected={on} aria-controls={ids.panel}
                  tabIndex={on ? 0 : -1} onClick={() => onChange(t.key)} onKeyDown={(e) => move(e, i)}>
            {t.text}
          </button>
        );
      })}
    </div>
  );
}
