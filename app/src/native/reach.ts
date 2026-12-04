import { API_URL } from "../data/api/backendConfig";

/**
 * Whether the college's computer answers right now. A request that gets no
 * answer (a network error, 502/503/504, nothing within 6 s) calls `markAway()`;
 * from then on the app answers from what the phone kept, and a quiet check of
 * `/health` every 15 s (doubling to 60 s) tells it when to go back.
 */

export const ANSWER_MS = 6000;
export const PROBE_FIRST_MS = 15_000;
export const PROBE_MAX_MS = 60_000;

let away = false;
let delay = PROBE_FIRST_MS;
let timer: ReturnType<typeof setTimeout> | undefined;
const backListeners = new Set<() => void>();

export const isAway = () => away;

/** Called once when the server answers again. */
export function onBack(fn: () => void): () => void {
  backListeners.add(fn);
  return () => backListeners.delete(fn);
}

async function probe(): Promise<boolean> {
  const ctl = new AbortController();
  const stop = setTimeout(() => ctl.abort(), ANSWER_MS);
  try {
    const res = await fetch(`${API_URL}/health`, { signal: ctl.signal, cache: "no-store" });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(stop);
  }
}

function schedule() {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    if (!away) return;
    if (await probe()) {
      away = false;
      delay = PROBE_FIRST_MS;
      for (const fn of [...backListeners]) fn();
      return;
    }
    delay = Math.min(delay * 2, PROBE_MAX_MS);
    schedule();
  }, delay);
}

export function markAway(): void {
  if (away) return;
  away = true;
  delay = PROBE_FIRST_MS;
  schedule();
}

/** Check now instead of waiting (the app came to the front, the network returned). */
export function checkNow(): void {
  if (!away) return;
  delay = PROBE_FIRST_MS;
  clearTimeout(timer);
  void (async () => {
    if (await probe() && away) {
      away = false;
      delay = PROBE_FIRST_MS;
      clearTimeout(timer);
      for (const fn of [...backListeners]) fn();
    } else if (away) schedule();
  })();
}

/** For tests only. */
export function resetReach(): void {
  away = false;
  delay = PROBE_FIRST_MS;
  clearTimeout(timer);
  backListeners.clear();
}
