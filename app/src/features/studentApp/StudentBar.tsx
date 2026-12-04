import { Icon, S_ICONS } from "./parts";
import { barKeyOf, onBarTap, BAR_KEYS, moreTabs, type BarKey, type BarTap } from "./bar";
import type { STab } from "./portal";
import { MoreSheet } from "../../ui/MoreSheet";

const LABELS: Record<BarKey, string> = { slot: "", week: "Timetable", attendance: "Attendance", homework: "Homework", more: "More" };
const ICONS: Record<BarKey, keyof typeof S_ICONS> = { slot: "now", week: "week", attendance: "attendance", homework: "homework", more: "more" };
const MORE_ITEMS: Record<string, [string, keyof typeof S_ICONS]> = {
  home: ["Home", "today"], material: ["Material", "material"], notices: ["Notices", "notice"], doubts: ["Doubts", "doubts"], settings: ["Settings", "settings"],
};

/** The bottom bar of a phone: exactly five places. */
export function StudentBar({ tab, slot, homework, requests, moreCount, onTap }: {
  tab: STab; slot: "now" | "home"; homework: number; requests: number; moreCount: number; onTap: (t: BarTap) => void;
}) {
  const active = barKeyOf(tab, slot);
  return (
    <nav className="s-tabbar" aria-label="Main">
      {BAR_KEYS.map((k) => {
        const label = k === "slot" ? (slot === "now" ? "Now" : "Home") : LABELS[k];
        const icon = k === "slot" ? (slot === "now" ? S_ICONS.now : S_ICONS.today) : S_ICONS[ICONS[k]];
        const count = k === "homework" ? homework : k === "slot" && slot === "home" ? requests : k === "more" ? moreCount : 0;
        return (
          <button key={k} type="button" aria-current={active === k ? "page" : undefined}
            aria-haspopup={k === "more" ? "dialog" : undefined} onClick={() => onTap(onBarTap(k, tab, slot))}>
            <span className="s-nav-ic"><Icon d={icon} size={20} /></span>
            <span>{label}</span>
            {count > 0 && <span className="s-count">{count}</span>}
          </button>
        );
      })}
    </nav>
  );
}

/** What More lists, with the unread count of Doubts (and, during class hours, Home with what the office asked). */
export function StudentMore({ open, tab, slot = "home", requests = 0, doubtsUnread, onClose, onPick }: {
  open: boolean; tab: STab; slot?: "now" | "home"; requests?: number; doubtsUnread: number; onClose: () => void; onPick: (t: STab) => void;
}) {
  const items = moreTabs(slot).map((k) => ({
    key: k, label: MORE_ITEMS[k][0], icon: <Icon d={S_ICONS[MORE_ITEMS[k][1]]} size={20} />, active: tab === k,
    count: k === "doubts" ? doubtsUnread : k === "home" ? requests : 0,
  }));
  return <MoreSheet open={open} onClose={onClose} items={items} onPick={(k) => onPick(k as STab)} />;
}
