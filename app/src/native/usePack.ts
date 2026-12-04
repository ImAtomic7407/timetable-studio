import { useEffect } from "react";
import { refreshLive, useLive } from "../data/api/live";
import { refreshPack } from "./pack";
import { sendOutbox } from "./outbox";
import { LIVE_TOPICS } from "./packMap";
import { keepsCopy } from "./platform";
import { checkNow, onBack } from "./reach";
import { onOpen } from "./vault";

export const PACK_EVERY_MS = 5 * 60_000;

/**
 * Keeps the phone's pack current while the app is open: when the live line says
 * something changed, when the app comes to the front, and every 5 minutes.
 * When the college's computer answers again the pack is refreshed and every open
 * screen looks again once. Does nothing in a normal browser.
 */
export function usePackUpdates(enabled: boolean): void {
  const on = enabled && keepsCopy();
  useLive(LIVE_TOPICS, () => { if (on) void refreshPack(); });
  useEffect(() => {
    if (!on) return;
    // Signed in (or back): a teacher's waiting uploads go now with this session, then with every update.
    const update = () => { void refreshPack(); void sendOutbox(); };
    update();
    // Just signed in: the copy is made a moment after the app opens, so the first try above finds it shut.
    const offOpen = onOpen(update);
    const timer = setInterval(update, PACK_EVERY_MS);
    const front = () => { if (document.visibilityState === "visible") { checkNow(); void refreshPack(); } };
    document.addEventListener("visibilitychange", front);
    const off = onBack(() => { void refreshPack(); refreshLive(); });
    return () => { offOpen(); clearInterval(timer); document.removeEventListener("visibilitychange", front); off(); };
  }, [on]);
}
