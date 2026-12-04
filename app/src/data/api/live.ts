import { useEffect, useRef } from "react";
import { API_URL } from "./backendConfig";
import { getToken, onTokenChange } from "./apiClient";

/**
 * One WebSocket per open tab, to /api/live. The server sends `{ topics: [...] }`
 * the moment something changes ("leave", "messages", "notifications", "cover",
 * "attendance", "timetables", "setup", "users"), and every page that shows that
 * topic reloads straight away — no waiting for a timer, no clicking the bell.
 *
 * Pages use `useLive(topics, reload)`. `reload(ids)` gets the ids of the records
 * that changed, so a page can fetch just those; `null` means "can't tell, look
 * at everything". The server only sends a topic to those allowed to see it.
 * If the line drops (wifi, sleep, server restart) it reconnects with a growing
 * pause, and on the way back every page reloads once so nothing missed in
 * between is lost. While it is down, pages fall back to checking every 15 seconds.
 */

/** Ids that changed since the last reload, or null for "everything". */
export type Changed = readonly string[] | null;
type Listener = { topics: readonly string[]; run: (ids: Changed) => void };

const listeners = new Set<Listener>();
let socket: WebSocket | null = null;
let connected = false;
let retry = 0;
let retryTimer: number | undefined;
let everConnected = false;

const FALLBACK_MS = 15_000;

function liveUrl() {
  return (API_URL || window.location.origin).replace(/^http/, "ws") + "/api/live";
}

/** Several changes in a burst (a save that also notifies) reload a page once. */
const pending = new Map<Listener, number>();
const gathered = new Map<Listener, Set<string> | null>();
function schedule(l: Listener, ids: readonly string[] | null = null) {
  // Gather a burst's ids; one change that can't name them makes it "everything".
  const had = gathered.has(l) ? gathered.get(l)! : new Set<string>();
  gathered.set(l, had && ids ? new Set([...had, ...ids]) : null);
  if (pending.has(l)) return;
  pending.set(l, window.setTimeout(() => {
    pending.delete(l);
    const got = gathered.get(l);
    gathered.delete(l);
    l.run(got ? [...got] : null);
  }, 120));
}

function everyone() {
  for (const l of listeners) schedule(l);
}

function connect() {
  window.clearTimeout(retryTimer);
  const token = getToken();
  if (socket || !token || !listeners.size) return;
  const ws = new WebSocket(liveUrl());
  socket = ws;
  ws.onopen = () => ws.send(JSON.stringify({ token }));
  ws.onmessage = (e) => {
    let msg: { hello?: boolean; topics?: string[]; ids?: string[] };
    try { msg = JSON.parse(String(e.data)); } catch { return; }
    if (msg.hello) {
      connected = true;
      retry = 0;
      // Back after a drop: catch up on whatever changed meanwhile.
      if (everConnected) everyone();
      everConnected = true;
      return;
    }
    const topics = msg.topics ?? [];
    const ids = msg.ids?.length ? msg.ids : null;
    for (const l of listeners) if (l.topics.some((t) => topics.includes(t))) schedule(l, ids);
  };
  ws.onclose = (e) => {
    if (socket === ws) socket = null;
    connected = false;
    if (!listeners.size) return;
    // Refused sign-in (4001): the session is gone; try again slowly in case a new one arrives.
    const wait = e.code === 4001 ? 30_000 : Math.min(1000 * 2 ** retry++, 15_000);
    retryTimer = window.setTimeout(connect, wait);
  };
  ws.onerror = () => ws.close();
}

function disconnect() {
  window.clearTimeout(retryTimer);
  const ws = socket;
  socket = null;
  connected = false;
  ws?.close();
}

function wake() {
  if (document.visibilityState !== "visible" || !listeners.size) return;
  if (!socket) { retry = 0; connect(); }
  everyone();
}

/** Reconnect now and reload every open screen once (the phone app calls this on resume and when the network returns). */
export function refreshLive() { wake(); }

// Coming back to the tab or the network: reconnect now and look again.
if (typeof window !== "undefined") {
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("online", wake);
}

/**
 * Reload `reload` whenever the server says one of `topics` changed. Keeps the
 * latest `reload` without reconnecting, so callers needn't memoise it.
 */
export function useLive(topics: readonly string[], reload: (ids: Changed) => void) {
  const ref = useRef(reload);
  ref.current = reload;
  const key = topics.join(",");

  useEffect(() => {
    const l: Listener = { topics: key.split(","), run: (ids) => ref.current(ids) };
    listeners.add(l);
    connect();
    const fallback = window.setInterval(() => {
      if (!connected) {
        connect();
        l.run(null);
      }
    }, FALLBACK_MS);
    return () => {
      listeners.delete(l);
      window.clearInterval(fallback);
      window.clearTimeout(pending.get(l));
      pending.delete(l);
      gathered.delete(l);
      if (!listeners.size) disconnect();
    };
  }, [key]);
}

// After sign-out, a new sign-in or a switch of account, start over with the new session.
onTokenChange(() => {
  disconnect();
  everConnected = false;
  retry = 0;
  connect();
});
