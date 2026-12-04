/**
 * The small click (and buzz, where the phone allows it) as each period passes
 * the middle of the Today screen. Browsers only allow sound after a tap or key,
 * so the audio is unlocked on the first one.
 */
import { hapticTick } from "../../native";

export type Feel = { tick: boolean; buzz: boolean };

const KEY = "tts.feel";
export function readFeel(): Feel {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (v && typeof v.tick === "boolean" && typeof v.buzz === "boolean") return v;
  } catch { /* nothing saved */ }
  return { tick: true, buzz: true };
}
export function saveFeel(f: Feel) {
  try { localStorage.setItem(KEY, JSON.stringify(f)); } catch { /* private window */ }
  feel = f;
}

let feel = readFeel();
let ctx: AudioContext | null = null;
let noise: AudioBuffer | null = null;

export function unlockAudio() {
  if (ctx) { if (ctx.state === "suspended") void ctx.resume(); return; }
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx = new AC();
    const len = Math.floor(ctx.sampleRate * 0.014);
    noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 5);
  } catch { ctx = null; }
}

let armed = false;
/** Listen for the first tap or key once, for the whole app. */
export function armAudio() {
  if (armed) return;
  armed = true;
  for (const e of ["pointerdown", "keydown", "touchstart"]) window.addEventListener(e, unlockAudio, { passive: true });
}

export function tick(strong = false) {
  // In the phone app the buzz is the phone's own tap feel; a browser gets the vibration call.
  if (feel.buzz && !hapticTick(strong) && "vibrate" in navigator) { try { navigator.vibrate(strong ? 14 : 7); } catch { /* not allowed */ } }
  if (!feel.tick || !ctx || !noise || ctx.state !== "running") return;
  const src = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
  src.buffer = noise;
  bp.type = "bandpass"; bp.frequency.value = strong ? 2400 : 3400; bp.Q.value = 1.4;
  g.gain.value = strong ? 0.55 : 0.38;
  src.connect(bp).connect(g).connect(ctx.destination);
  src.start();
}
