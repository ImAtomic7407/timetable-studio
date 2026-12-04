import qrcode from "qrcode-generator";
import type { CardFace } from "./cardFiles";

/**
 * One card as a PNG picture, drawn the way the card on screen looks (white,
 * the college's name, the QR, the name, the line under it, the code). The size
 * is a wallet card standing up (54 × 85.6 mm) at 300 dots per inch, so it
 * prints sharp at card size and can be cut out along its thin border.
 */
export const CARD = { width: 638, height: 1011, pad: 48 } as const;
export const COLLEGE = "Demo College";

/** The QR as rows of dark (true) and light squares, with the four-square quiet border scanners need. Same settings as `ui/QrCode`. */
export function qrMatrix(payload: string, quiet = 4): boolean[][] {
  const qr = qrcode(0, "M");
  qr.addData(payload);
  qr.make();
  const n = qr.getModuleCount();
  const size = n + quiet * 2;
  return Array.from({ length: size }, (_, r) =>
    Array.from({ length: size }, (_, c) => {
      const y = r - quiet, x = c - quiet;
      return y >= 0 && x >= 0 && y < n && x < n && qr.isDark(y, x);
    }),
  );
}

/** Whole squares only, so every square is the same number of dots and the code stays crisp. */
export const cellSize = (box: number, cells: number) => Math.max(1, Math.floor(box / cells));

/**
 * Text broken into lines that fit, at most `max` lines; a word longer than a
 * line is kept whole (the size is made smaller instead, see `fitName`).
 */
export function wrapLines(text: string, width: number, measure: (s: string) => number, max = 2): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (!line || measure(next) <= width) line = next;
    else { lines.push(line); line = w; }
  }
  if (line) lines.push(line);
  if (lines.length <= max) return lines;
  return [...lines.slice(0, max - 1), lines.slice(max - 1).join(" ")];
}

/** The biggest name size (from `start` down to `min`) at which the name fits in two lines. */
export function fitName(text: string, width: number, measureAt: (s: string, px: number) => number, start = 46, min = 28): { px: number; lines: string[] } {
  for (let px = start; px >= min; px -= 2) {
    const lines = wrapLines(text, width, (s) => measureAt(s, px), 2);
    if (lines.every((l) => measureAt(l, px) <= width)) return { px, lines };
  }
  return { px: min, lines: wrapLines(text, width, (s) => measureAt(s, min), 2) };
}

type Fonts = { body: string; display: string; mono: string };

/** The app's own fonts, read from its CSS, and waited for so the card is not drawn in a stand-in font. */
export async function cardFonts(): Promise<Fonts> {
  const css = getComputedStyle(document.documentElement);
  const pick = (v: string, fallback: string) => css.getPropertyValue(v).trim() || fallback;
  const fonts = { body: pick("--body", "system-ui, sans-serif"), display: pick("--display", "Georgia, serif"), mono: pick("--mono", "ui-monospace, monospace") };
  try {
    await Promise.all([document.fonts.load(`600 46px ${fonts.display}`), document.fonts.load(`400 30px ${fonts.body}`), document.fonts.load(`500 26px ${fonts.mono}`)]);
  } catch { /* a font that will not load: the fallback is drawn instead */ }
  return fonts;
}

export function drawCard(face: CardFace, fonts: Fonts, college = COLLEGE): Promise<Blob> {
  const { width: W, height: H, pad } = CARD;
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return Promise.reject(new Error("This browser cannot draw the cards."));

  // The card and a thin border to cut along.
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "#d6d1c7";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(1, 1, W - 2, H - 2, 28);
  ctx.stroke();

  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  const mid = W / 2;
  const textWidth = W - pad * 2;

  ctx.fillStyle = "#5e584d";
  ctx.font = `600 24px ${fonts.body}`;
  if ("letterSpacing" in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = "4px";
  ctx.fillText(college.toUpperCase(), mid, pad + 44, textWidth);
  if ("letterSpacing" in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = "0px";

  // The QR, whole squares only.
  const grid = qrMatrix(face.payload);
  const box = W - pad * 2 - 20;
  const cell = cellSize(box, grid.length);
  const drawn = cell * grid.length;
  const qx = Math.round((W - drawn) / 2);
  const qy = pad + 76 + Math.round((box - drawn) / 2);
  ctx.fillStyle = "#16130e";
  grid.forEach((row, r) => row.forEach((dark, c) => { if (dark) ctx.fillRect(qx + c * cell, qy + r * cell, cell, cell); }));

  let y = pad + 76 + box + 64;
  const name = fitName(face.name, textWidth, (s, px) => { ctx.font = `600 ${px}px ${fonts.display}`; return ctx.measureText(s).width; });
  ctx.fillStyle = "#16130e";
  ctx.font = `600 ${name.px}px ${fonts.display}`;
  for (const l of name.lines) { ctx.fillText(l, mid, y, textWidth); y += Math.round(name.px * 1.2); }

  y += 8;
  ctx.fillStyle = "#3a352d";
  ctx.font = `400 30px ${fonts.body}`;
  ctx.fillText(face.line, mid, y, textWidth);

  if (face.code) {
    ctx.fillStyle = "#5e584d";
    if (face.codeLabel) {
      ctx.font = `400 22px ${fonts.body}`;
      ctx.fillText(face.codeLabel, mid, H - pad - 44, textWidth);
    }
    ctx.font = `500 26px ${fonts.mono}`;
    ctx.fillText(face.code, mid, H - pad - 4, textWidth);
  }

  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("The card could not be drawn."))), "image/png"));
}
