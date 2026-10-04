/**
 * Small interface sounds, made in the browser (no audio files): a soft tick
 * when a button, link or switch is pressed, and a gentle two-note ping when a
 * new notice arrives. Quiet on purpose; off with one switch in Settings, and
 * the choice is kept on this device.
 *
 * Browsers only allow sound after the person has touched the page, so the
 * audio engine starts on the first press; a notice before that stays silent.
 */
const KEY = "tt.sounds";

let ctx: AudioContext | null = null;
let enabled = read();

function read(): boolean {
  try { return localStorage.getItem(KEY) !== "off"; } catch { return true; }
}

export function soundsOn() { return enabled; }

export function setSoundsOn(on: boolean) {
  enabled = on;
  try { localStorage.setItem(KEY, on ? "on" : "off"); } catch { /* this tab only */ }
  if (on) click();
}

function audio(): AudioContext | null {
  if (!enabled) return null;
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

/** One short note with a quick rise and a soft fall. */
function tone(a: AudioContext, freq: number, start: number, length: number, peak: number, type: OscillatorType = "sine") {
  const osc = a.createOscillator();
  const gain = a.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  osc.connect(gain).connect(a.destination);
  osc.start(start);
  osc.stop(start + length + 0.02);
}

let lastClick = 0;
export function click() {
  const a = audio();
  if (!a) return;
  const now = a.currentTime;
  if (now - lastClick < 0.04) return; // one tick per press, not per nested element
  lastClick = now;
  tone(a, 1650, now, 0.035, 0.035, "triangle");
}

let lastPing = 0;
export function ping() {
  const a = audio();
  if (!a || a.state !== "running") return;
  const now = a.currentTime;
  if (now - lastPing < 1.5) return; // a burst of notices rings once
  lastPing = now;
  tone(a, 988, now, 0.35, 0.07);          // B5
  tone(a, 1319, now + 0.11, 0.5, 0.06);   // E6
}

/** Tick on every press of something pressable, anywhere in the app. Call once. */
export function installClickSounds() {
  const pressable = 'button:not(:disabled), a[href], [role="button"], [role="tab"], [role="switch"], input[type="checkbox"], input[type="radio"], select, summary, label.check';
  document.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const el = (e.target as Element | null)?.closest?.(pressable);
    if (el && !el.closest("[data-silent]")) click();
  }, { capture: true, passive: true });
}
