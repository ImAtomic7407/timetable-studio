import { useEffect, useRef } from "react";
import { API_URL } from "./backendConfig";
import { getToken, onTokenChange } from "./apiClient";

/**
 * One WebSocket per open tab, to /api/live. The server sends `{ topics: [...] }`
 * the moment something changes ("leave", "messages", "notifications", "cover",
 * "attendance", "timetables", "setup", "users"), and every page that shows that
 * topic reloads straight away — no waiting for a timer, no clicking the bell.
 *
 * Pages use `useLive(topics, reload)`. If the line drops (wifi, sleep, server
 * restart) it reconnects with a growing pause, and on the way back every page
 * reloads once so nothing missed in between is lost. While it is down, pages
 * fall back to checking every 15 seconds.
 */

type Listener = { topics: readonly string[]; run: () => void };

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
function schedule(l: Listener) {
  if (pending.has(l)) return;
  pending.set(l, window.setTimeout(() => {
    pending.delete(l);
    l.run();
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
    let msg: { hello?: boolean; topics?: string[] };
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
    for (const l of listeners) if (l.topics.some((t) => topics.includes(t))) schedule(l);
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

// Coming back to the tab or the network: reconnect now and look again.
if (typeof window !== "undefined") {
  const wake = () => {
    if (document.visibilityState !== "visible" || !listeners.size) return;
    if (!socket) { retry = 0; connect(); }
    everyone();
  };
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("online", wake);
}

/**
 * Reload `reload` whenever the server says one of `topics` changed. Keeps the
 * latest `reload` without reconnecting, so callers needn't memoise it.
 */
export function useLive(topics: readonly string[], reload: () => void) {
  const ref = useRef(reload);
  ref.current = reload;
  const key = topics.join(",");

  useEffect(() => {
    const l: Listener = { topics: key.split(","), run: () => ref.current() };
    listeners.add(l);
    connect();
    const fallback = window.setInterval(() => {
      if (!connected) {
        connect();
        l.run();
      }
    }, FALLBACK_MS);
    return () => {
      listeners.delete(l);
      window.clearInterval(fallback);
      window.clearTimeout(pending.get(l));
      pending.delete(l);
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
