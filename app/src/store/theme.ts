import type { Theme, ThemePref } from "@core/types";

/**
 * Light, dark or "auto" (follow the phone or computer) is kept on the account,
 * so every device a person signs in on agrees. The browser keeps only the last
 * look it painted (`tts.theme.last`, read by index.html before anything loads),
 * so a reload or the sign-in page never flashes the other look.
 */
export const LAST_LOOK = "tts.theme.last";

/** Every account, browser and phone opens light until someone picks dark or auto. */
export const DEFAULT_LOOK: Theme = "light";

/** The choice to show: the account's, else the look this browser painted last, else light. */
export function prefOf(saved: ThemePref | null | undefined, last: Theme | null): ThemePref {
  return saved ?? last ?? DEFAULT_LOOK;
}

export function isThemePref(v: unknown): v is ThemePref {
  return v === "light" || v === "dark" || v === "auto";
}

/** What the screen shows for a choice: "auto" follows the device. */
export function lookFor(pref: ThemePref, deviceDark: boolean): Theme {
  return pref === "auto" ? (deviceDark ? "dark" : "light") : pref;
}

/** The look this browser painted last, or null on a browser that has none. */
export function lastLook(): Theme | null {
  try {
    const v = localStorage.getItem(LAST_LOOK);
    return v === "light" || v === "dark" ? v : null;
  } catch { return null; }
}

/**
 * Before the choice was kept on the account, each browser kept it under the
 * person's id. Read it once (and forget it) so nobody loses the look they had.
 */
export function takeOldChoice(userId: string): Theme | null {
  try {
    const key = `tts.theme.${userId}`;
    const v = localStorage.getItem(key);
    if (v !== null) localStorage.removeItem(key);
    return v === "light" || v === "dark" ? v : null;
  } catch { return null; }
}
