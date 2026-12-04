import { useEffect, useRef } from "react";
import { decideBack, type BackStep } from "./rules";
import { stepBack, trailDepth } from "../ui/places";

type Entry = { id: number; close: () => void };
const stack: Entry[] = [];
let nextId = 1;
type Home = { isHome: () => boolean; goHome: () => void };
let home: Home | null = null;
let lastPressAt: number | null = null;
const hintListeners = new Set<() => void>();

/** Something is open that the back button should close first. Returns the way to take it off the stack. */
export function pushBack(close: () => void): () => void {
  const id = nextId++;
  stack.push({ id, close });
  return () => { const i = stack.findIndex((e) => e.id === id); if (i >= 0) stack.splice(i, 1); };
}
export function backDepth(): number { return stack.length; }

/** An app says which tab is its home and how to get there. */
export function registerHome(h: Home | null) { home = h; }

export function onBackHint(fn: () => void): () => void {
  hintListeners.add(fn);
  return () => { hintListeners.delete(fn); };
}

/** The back button was pressed. "exit" means the app should close. */
export function handleBack(now = Date.now()): BackStep {
  const step = decideBack({ stackSize: stack.length, trailDepth: trailDepth(), onHomeTab: home ? home.isHome() : true, lastPressAt, now });
  if (step === "pop") { lastPressAt = null; stack[stack.length - 1].close(); }
  else if (step === "trail") { lastPressAt = null; stepBack(); }
  else if (step === "home") { lastPressAt = null; home?.goHome(); }
  else if (step === "hint") { lastPressAt = now; hintListeners.forEach((f) => f()); }
  else lastPressAt = null;
  return step;
}

/** For a sheet, card, chat or detail view: while `open`, the back button closes it. */
export function useBackClose(open: boolean, close: () => void) {
  const ref = useRef(close);
  ref.current = close;
  useEffect(() => {
    if (!open) return;
    return pushBack(() => ref.current());
  }, [open]);
}

/** For an app: which tab is home and how to go there. */
export function useBackHome(isHome: boolean, goHome: () => void) {
  const state = useRef({ isHome, goHome });
  state.current = { isHome, goHome };
  useEffect(() => {
    const h: Home = { isHome: () => state.current.isHome, goHome: () => state.current.goHome() };
    registerHome(h);
    return () => { if (home === h) registerHome(null); };
  }, []);
}

/** For tests: forget everything. */
export function resetBack() { stack.length = 0; home = null; lastPressAt = null; hintListeners.clear(); }
