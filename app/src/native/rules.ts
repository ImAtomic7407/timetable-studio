/** Plain rules for the phone shell. No Capacitor and no React here, so they can be tested alone. */

export const EXIT_WINDOW_MS = 2000;
/** Away from the app longer than this: look at the open screen again when it comes back. */
export const AWAY_MS = 5 * 60_000;

export type BackStep = "pop" | "trail" | "home" | "hint" | "exit";

/**
 * What the Android back button does:
 * 1. something open (a sheet, a card, a chat): close it;
 * 2. a place came before this one (another page, tab or student): step back to it, again and again;
 * 3. at the first place but not the home tab: go to the home tab;
 * 4. on the home tab: a hint, and only a second press within 2 seconds leaves.
 */
export function decideBack(s: { stackSize: number; trailDepth?: number; onHomeTab: boolean; lastPressAt: number | null; now: number }): BackStep {
  if (s.stackSize > 0) return "pop";
  if ((s.trailDepth ?? 0) > 0) return "trail";
  if (!s.onHomeTab) return "home";
  if (s.lastPressAt !== null && s.now - s.lastPressAt <= EXIT_WINDOW_MS) return "exit";
  return "hint";
}

/** True when the app was away long enough that what it shows may be old. */
export function awayLong(pausedAt: number | null, now: number): boolean {
  return pausedAt !== null && now - pausedAt > AWAY_MS;
}

/** Icon colour for the status bar: dark icons on a light look, light icons on a dark look. */
export function statusIcons(look: "light" | "dark"): "dark-icons" | "light-icons" {
  return look === "dark" ? "light-icons" : "dark-icons";
}

/** Only plain web links leave the college app for the in-app browser. */
export function isOutsideLink(url: string): boolean {
  try { const u = new URL(url); return u.protocol === "https:" || u.protocol === "http:"; } catch { return false; }
}

export const WORDS = {
  backHint: "Press back again to close",
  cameraOff: "The camera is off for DMU. Allow it in Settings → Apps → DMU → Permissions.",
} as const;
