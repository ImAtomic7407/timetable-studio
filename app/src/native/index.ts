import { App } from "@capacitor/app";
import { Browser } from "@capacitor/browser";
import { Haptics, ImpactStyle } from "@capacitor/haptics";
import { Network } from "@capacitor/network";
import { SplashScreen } from "@capacitor/splash-screen";
import { StatusBar, Style } from "@capacitor/status-bar";
import { refreshLive } from "../data/api/live";
import { handleBack } from "./back";
import { isNative } from "./platform";
import { checkNow, onBack } from "./reach";
import { sendWaiting, sendWhenPossible } from "./queue";
import { sendOutbox } from "./outbox";

/** Waiting marks (signed, no session needed) and waiting uploads (the teacher's own session). */
const sendAll = () => { void sendWaiting(); void sendOutbox(); };
import { awayLong, isOutsideLink, statusIcons } from "./rules";
import { paintEdges, rememberLook } from "./look";

export { isNative } from "./platform";
export { useBackClose, useBackHome } from "./back";
export { usePackUpdates } from "./usePack";
export { paintFirst } from "./pack";
export { BackHint } from "./BackHint";
export { WORDS } from "./rules";

let started = false;
let painted = "";

/**
 * The strips above and below the page (status and navigation bar) take the colours the page shows
 * at its top and bottom edge, icons to match (native/look.ts). An APK older than that only gets the
 * status bar in the page colour.
 */
function paintStatusBar() {
  // Every side (office, teacher, student) paints its page with the same --bg token.
  const colour = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
  const look = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
  void paintEdges(colour).then((done) => {
    if (done) return;
    const key = `${colour}|${look}`;
    if (key === painted) return;
    painted = key;
    void StatusBar.setOverlaysWebView({ overlay: false }).catch(() => {});
    if (colour) void StatusBar.setBackgroundColor({ color: colour }).catch(() => {});
    if (colour) rememberLook(colour);
    // The plugin's "Dark" style means light icons (for a dark bar).
    void StatusBar.setStyle({ style: statusIcons(look) === "light-icons" ? Style.Dark : Style.Light }).catch(() => {});
  });
}

/** Called once from main.tsx. Does nothing in a normal browser. */
export function initNative() {
  if (started || !isNative()) return;
  started = true;

  // The splash goes after the first real paint, never on a timer.
  requestAnimationFrame(() => requestAnimationFrame(() => { void SplashScreen.hide().catch(() => {}); }));

  void App.addListener("backButton", () => { if (handleBack() === "exit") void App.exitApp(); });

  let pausedAt: number | null = null;
  void App.addListener("appStateChange", ({ isActive }) => {
    if (!isActive) { pausedAt = Date.now(); return; }
    if (awayLong(pausedAt, Date.now())) refreshLive();
    pausedAt = null;
  });
  void Network.addListener("networkStatusChange", (s) => { if (s.connected) { checkNow(); refreshLive(); sendAll(); } });

  // Waiting marks go up by themselves whenever the college answers: at start, back online, app shown
  // again. Started here, before any sign-in, so a locked phone, the sign-in screen, a sign-out or another
  // person on the phone never holds them back.
  sendWhenPossible(sendAll);
  onBack(sendAll);

  // The status bar follows the look, and the app that is open (it appears after sign-in).
  let queued = false;
  const again = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; paintStatusBar(); });
  };
  new MutationObserver(again).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  new MutationObserver(again).observe(document.body, { childList: true, subtree: true });
  addEventListener("resize", again);
  paintStatusBar();
}

/** A short tick: a QR code was read, or a period passed the middle of Today. False on the web. */
export function hapticTick(strong = false): boolean {
  if (!isNative()) return false;
  void Haptics.impact({ style: strong ? ImpactStyle.Medium : ImpactStyle.Light }).catch(() => {});
  return true;
}

/** A link outside the college: the in-app browser tab on the phone, a new tab on the web. */
export function openOutside(url: string) {
  if (!isOutsideLink(url)) return;
  if (isNative()) void Browser.open({ url }).catch(() => {});
  else window.open(url, "_blank", "noopener,noreferrer");
}
