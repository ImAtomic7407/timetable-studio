import { Capacitor } from "@capacitor/core";

/** True only inside the phone app. Native-only things (status bar, haptics, Android files) check this. */
export function isNative(): boolean {
  try { return Capacitor.isNativePlatform(); } catch { return false; }
}

/**
 * Should this app keep the person's sealed copy, so it works when the college can't be reached?
 * Only the phone app (owner decision 2026-11-23): a browser keeps nothing, for students and teachers too.
 * Office accounts never get one (`vaultKindFor`).
 */
export function keepsCopy(): boolean {
  return isNative();
}

/** Should a read that gets no answer be answered from the kept copy? Only in the phone app. */
export function usesCopy(): boolean {
  return isNative();
}
