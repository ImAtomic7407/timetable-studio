import { registerPlugin } from "@capacitor/core";

/**
 * The strips above and below the page on the phone (status bar, navigation bar) take the
 * colours the page shows at its own top and bottom edge, so they always look part of the app,
 * in light and dark, office, teacher and student. DmuLookPlugin.java paints them and keeps them
 * for the next start, so a colour changed in tokens.css reaches the phone with no new APK.
 */
interface DmuLook {
  remember(opts: { bg: string }): Promise<void>;
  paint(opts: { top: string; bottom: string; bg: string }): Promise<void>;
}

const DmuLook = registerPlugin<DmuLook>("DmuLook");

/** Only a plain #rrggbb colour is kept; anything else is ignored. */
export function launchColour(raw: string): string | null {
  const v = raw.trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(v) ? v : null;
}

type RGBA = [number, number, number, number];

/** A computed background colour (both forms browsers give) as 0–255 red, green, blue and 0–1 alpha. */
export function parseColour(raw: string): RGBA | null {
  const v = raw.trim().toLowerCase();
  if (v === "transparent") return [0, 0, 0, 0];
  const legacy = /^rgba?\(([^)]*)\)$/.exec(v);
  const modern = /^color\(srgb\s+([^)]*)\)$/.exec(v);
  const body = legacy?.[1] ?? modern?.[1];
  if (body === undefined) return null;
  const parts = body.split(/[\s,/]+/).filter(Boolean).map((p) => (p.endsWith("%") ? Number(p.slice(0, -1)) / 100 : Number(p)));
  if (parts.length < 3 || parts.length > 4 || parts.some((n) => !Number.isFinite(n))) return null;
  const scale = modern ? 255 : 1;
  const [r, g, b] = parts.slice(0, 3).map((n) => Math.min(255, Math.max(0, n * scale)));
  const a = Math.min(1, Math.max(0, parts[3] ?? 1));
  return [r, g, b, a];
}

const hex = (n: number) => Math.round(n).toString(16).padStart(2, "0");

/**
 * The colour seen at one point: the backgrounds there from the element itself outwards,
 * laid over each other from the first solid one. Null when nothing there is solid.
 */
export function seenColour(layers: string[]): string | null {
  const parsed = layers.map(parseColour).filter((c): c is RGBA => c !== null);
  const solid = parsed.findIndex((c) => c[3] >= 0.999);
  if (solid < 0) return null;
  let [r, g, b] = parsed[solid];
  for (let i = solid - 1; i >= 0; i--) {
    const [cr, cg, cb, a] = parsed[i];
    r = cr * a + r * (1 - a); g = cg * a + g * (1 - a); b = cb * a + b * (1 - a);
  }
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

/** The colour the page shows at height y, near the left edge (clear of floating buttons and toasts), or null. */
function colourAt(y: number): string | null {
  const layers: string[] = [];
  for (let el = document.elementFromPoint(2, y); el; el = el.parentElement) {
    layers.push(getComputedStyle(el).backgroundColor);
  }
  return seenColour(layers);
}

let kept = "";

/**
 * Tells the phone the colours at the page's top and bottom edges (page colour as the fallback).
 * Returns false when this APK is older than the strips painting, so the caller can fall back.
 */
export async function paintEdges(pageColour: string): Promise<boolean> {
  const bg = launchColour(pageColour);
  if (!bg) return true;
  const top = colourAt(1) ?? bg;
  const bottom = colourAt(window.innerHeight - 1) ?? bg;
  const key = `${top}|${bottom}|${bg}`;
  if (key === kept) return true;
  try {
    await DmuLook.paint({ top, bottom, bg });
    kept = key;
    return true;
  } catch {
    return false;
  }
}

/** Older APKs: only keeps the page colour for the next start. */
export function rememberLook(raw: string) {
  const bg = launchColour(raw);
  if (bg) void DmuLook.remember({ bg }).catch(() => {});
}
