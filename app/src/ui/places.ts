import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Where someone is in an app (a page, a tab, an open student) is kept as a trail in the
 * browser's own history. So the phone's back button and the browser's back button both step
 * back to exactly the place before, and again, and again; never straight to the first page.
 *
 * Each app (office, teacher, student) keeps its own trail. The newest app that is open owns
 * the back button. A sign-in or sign-out starts a fresh trail (`newTrail`), so nobody can step
 * back into the pages of the person who used the screen before.
 */
/** `over`: the app was opened over another (view as a student), so one more step back leaves it. */
type Mark<P> = { app: string; trail: number; n: number; p: P; over?: boolean };

let trail = 1;
const open: string[] = [];

function markOf<P>(state: unknown): Mark<P> | null {
  const m = (state as { tts?: Mark<P> } | null)?.tts;
  return m && typeof m.app === "string" && typeof m.n === "number" && typeof m.trail === "number" ? m : null;
}

/** The app whose trail the back button walks: the newest one open. */
export function activeApp(): string | null { return open[open.length - 1] ?? null; }

/** How many steps back the open app's trail goes from here (0 = at its start). */
export function trailDepth(state?: unknown): number {
  if (state === undefined && typeof history === "undefined") return 0;
  return depthOf(state === undefined ? history.state : state, activeApp(), trail);
}

/** The rule behind `trailDepth`: only a step of the open app, made since the last sign-in, counts. */
export function depthOf(state: unknown, app: string | null, currentTrail: number): number {
  const m = markOf(state);
  return m && m.app === app && m.trail === currentTrail ? m.n + (m.over ? 1 : 0) : 0;
}

/** One step back along the trail. False when there is nothing behind (the back button then goes home or hints). */
export function stepBack(): boolean {
  if (trailDepth() <= 0) return false;
  history.back();
  return true;
}

/** A sign-in or sign-out: what came before is no longer reachable with back. */
export function newTrail() { trail += 1; }

/** The places to keep alive while hidden, newest first: `k` joins (or moves to) the front, at most `max`. */
export function recent<K>(list: readonly K[], k: K, max: number): K[] {
  return [k, ...list.filter((x) => x !== k)].slice(0, max);
}

export type Places<P> = {
  place: P;
  /** Move to a place; back returns here. `replace` swaps the current place instead (no new step). */
  go: (p: P | ((cur: P) => P), opts?: { replace?: boolean }) => void;
  /** Start again at `p`, with nothing behind it (sign-in, sign-out, a different account). */
  restart: (p: P) => void;
};

/**
 * One app's place, kept in the browser's history. `same` decides whether two places are the
 * same one (so tapping the tab you are on adds no step). Places must be plain data.
 */
export function usePlaces<P>(app: string, start: P, same: (a: P, b: P) => boolean = Object.is,
  /** Given for an app drawn over another one: back from its first place closes it (this is called). */
  onLeave?: () => void): Places<P> {
  const [place, setPlace] = useState<P>(start);
  const cur = useRef({ p: start, n: 0 });
  const startRef = useRef(start);
  startRef.current = start;
  const sameRef = useRef(same);
  sameRef.current = same;
  const leaveRef = useRef(onLeave);
  leaveRef.current = onLeave;
  const over = useRef(false);
  const mounted = useRef(false);
  const began = useRef(false);

  const write = useCallback((p: P, n: number, push: boolean) => {
    // An app under another one (the office store under the teacher app) keeps its place but leaves history alone.
    const owner = activeApp();
    if (owner === null || owner === app) {
      const state = { ...(history.state ?? {}), tts: { app, trail, n, p, over: over.current || undefined } satisfies Mark<P> };
      try {
        if (push) history.pushState(state, ""); else history.replaceState(state, "");
      } catch { /* a place that cannot be kept still shows; back just goes home */ }
    }
    cur.current = { p, n };
    setPlace(p);
  }, [app]);

  useEffect(() => {
    mounted.current = true;
    const under = activeApp();
    open.push(app);
    // Written once per mount, not again on React's test re-mount. Over another app it is a new step.
    if (!began.current) {
      began.current = true;
      over.current = !!leaveRef.current && under !== null && under !== app;
      write(cur.current.p, 0, over.current);
    }
    const startTrail = trail;
    const onPop = (e: PopStateEvent) => {
      if (activeApp() !== app) return;
      const m = markOf<P>(e.state);
      // Back from the first place of an app drawn over another: that app's place is showing again.
      if (over.current && m && m.app !== app && open.includes(m.app)) {
        over.current = false; leaveRef.current?.(); return;
      }
      // A step from another app, or from before the last sign-in: show the start, nothing behind it.
      if (!m || m.app !== app || m.trail !== trail) { write(startRef.current, 0, false); return; }
      cur.current = { p: m.p, n: m.n };
      setPlace(m.p);
    };
    addEventListener("popstate", onPop);
    return () => {
      mounted.current = false;
      removeEventListener("popstate", onPop);
      const i = open.lastIndexOf(app);
      if (i >= 0) open.splice(i, 1);
      // Closed by its own button: walk history back to the place under it, as if back was pressed.
      setTimeout(() => {
        if (mounted.current || !over.current || trail !== startTrail) return;
        over.current = false;
        history.go(-(cur.current.n + 1));
      }, 0);
    };
  }, [app, write]);

  const go = useCallback((to: P | ((cur: P) => P), opts?: { replace?: boolean }) => {
    const c = cur.current;
    const p = typeof to === "function" ? (to as (cur: P) => P)(c.p) : to;
    if (sameRef.current(p, c.p)) return;
    write(p, opts?.replace ? c.n : c.n + 1, !opts?.replace);
  }, [write]);

  const restart = useCallback((p: P) => { newTrail(); write(p, 0, false); }, [write]);

  return { place, go, restart };
}

/** For tests: forget which apps are open. */
export function resetPlaces() { open.length = 0; trail = 1; }
