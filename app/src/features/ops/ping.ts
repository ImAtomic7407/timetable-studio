/**
 * The sound a successful scan makes: one soft, low ping, like a small felt
 * bell. Built in Web Audio so there is no file to ship.
 *
 * Browsers only allow sound after the person has clicked something, so
 * `unlockSound()` is called from the Mark button and the ping works from then on.
 */
let ctx: AudioContext | null = null;

export function unlockSound() {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
  } catch {
    ctx = null; // No audio on this machine; marking still works.
  }
}

export function softPing() {
  if (!ctx) return;
  const t = ctx.currentTime;
  const out = ctx.createGain();
  out.gain.setValueAtTime(0.0001, t);
  out.gain.exponentialRampToValueAtTime(0.2, t + 0.015);
  out.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);

  // Low-passed so it lands as a dull "tonk", not a bright beep.
  const tone = ctx.createBiquadFilter();
  tone.type = "lowpass";
  tone.frequency.value = 1100;
  tone.connect(out).connect(ctx.destination);

  for (const [freq, level] of [[587, 1], [1174, 0.18]] as const) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.94, t + 0.5);
    g.gain.value = level;
    osc.connect(g).connect(tone);
    osc.start(t);
    osc.stop(t + 0.95);
  }
}
