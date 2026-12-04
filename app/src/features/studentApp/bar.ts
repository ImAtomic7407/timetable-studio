import { openingTab, type STab } from "./portal";
import type { StudentHome } from "./studentApi";

/** The phone bar: Now/Home, Timetable, Attendance, Homework and More. */
export type BarKey = "slot" | "week" | "attendance" | "homework" | "more";
export const BAR_KEYS: BarKey[] = ["slot", "week", "attendance", "homework", "more"];
/** What More holds, in order. */
export const MORE_TABS: STab[] = ["material", "notices", "doubts", "settings"];
/** More's list: during class hours (the first slot shows Now) Home comes first, so it is never out of reach. */
export const moreTabs = (slot: "now" | "home"): STab[] => (slot === "now" ? ["home", ...MORE_TABS] : MORE_TABS);

/** The first slot shows Now during class hours and Home the rest of the day (the same clock rule as when the app opens). */
export function slotTab(home: Pick<StudentHome, "todayClasses"> | null, now: string): "now" | "home" {
  return home ? openingTab(home, now) : "home";
}

/** Which bar item shows as the current one for a tab (Home sits behind More while the first slot shows Now). */
export function barKeyOf(tab: STab, slot: "now" | "home" = "home"): BarKey {
  if (tab === "home" && slot === "now") return "more";
  if (tab === "now" || tab === "home") return "slot";
  if (tab === "week" || tab === "attendance" || tab === "homework") return tab;
  return "more";
}

export type BarTap = { kind: "more" } | { kind: "top" } | { kind: "go"; tab: STab };

/** What a tap on a bar item does: open More, scroll the open tab to the top, or go to the tab. */
export function onBarTap(key: BarKey, current: STab, slot: "now" | "home"): BarTap {
  if (key === "more") return { kind: "more" };
  if (barKeyOf(current, slot) === key) return { kind: "top" };
  return { kind: "go", tab: key === "slot" ? slot : key };
}

/** Unread things behind More: unanswered doubts, and during class hours what the office asked (Home is in More then). */
export function moreCount(doubtsUnread: number, requests = 0, slot: "now" | "home" = "home"): number {
  return Math.max(0, doubtsUnread) + (slot === "now" ? Math.max(0, requests) : 0);
}
