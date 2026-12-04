/**
 * The sign-in page's brand loop: Demo University, Rivertown, then Timetable
 * Studio, then FiWpy, round and round, each in the same place at the same size
 * for the same time (none is "under" another). One shape links them: the
 * crest's white disc twists into Timetable Studio's black square, the square
 * shrinks into FiWpy's blue dot, the dot bounces F → W → i, then flies back
 * and grows into the disc. Plain numbers here so the timing can be checked
 * without a browser; `BrandLoop.tsx` measures the page and plays them.
 */

/**
 * The round as drawn: every time below is a moment in these 10,800 ms. It is
 * played slower (`PACE`) so the panel feels calm; nobody waits on it.
 */
export const ROUND_MS = 10800;
export const PACE = 5 / 3;
/** One full round as played, in milliseconds (18 s). */
export const LOOP_MS = ROUND_MS * PACE;

export type Pt = { x: number; y: number };
/** Where things sit on the stage, in pixels, measured after layout. */
export type Geometry = {
  /** Centre of the crest's disc (Timetable Studio's square sits on the same spot). */
  mark: Pt;
  /** The disc's width: the shape is drawn at this size and scaled. */
  disc: number;
  /** Timetable Studio's square, and FiWpy's dot. */
  seal: number;
  dot: number;
  /** Where the dot rests on the i, and the middles of the F and the W. */
  rest: Pt;
  fx: number;
  wx: number;
  /** FiWpy's letter size: bounce heights are measured in it. */
  em: number;
};

/** On the gold panel: the crest's white disc, Timetable Studio's black square, FiWpy's royal-blue dot (same as `.si-brand` in app.css). */
export const COLORS = { disc: "#ffffff", seal: "#16110a", dot: "#1d3a94" };

const OUT = "cubic-bezier(0.16, 1, 0.3, 1)";
const IN = "cubic-bezier(0.55, 0, 0.75, 0.3)";
const INOUT = "cubic-bezier(0.65, 0, 0.35, 1)";
const UP = "cubic-bezier(0.25, 0.6, 0.4, 1)";
const DOWN = "cubic-bezier(0.6, 0, 0.85, 0.4)";

type Frame = Keyframe & { offset: number };
/** A keyframe at a time in the round. */
const at = (ms: number, k: Keyframe, easing?: string): Frame => ({ ...k, offset: ms / ROUND_MS, ...(easing ? { easing } : {}) });

/** Keyframes for the shape that travels between the three marks. */
export function orbFrames(g: Geometry): Frame[] {
  const s = (w: number) => w / g.disc;
  const o = (p: Pt, sx: number, sy = sx, r = 0, color = COLORS.disc, radius = "50%"): Keyframe => ({
    transform: `translate(${p.x - g.disc / 2}px, ${p.y - g.disc / 2}px) rotate(${r}deg) scale(${sx}, ${sy})`,
    backgroundColor: color,
    borderRadius: radius,
  });
  const disc = o(g.mark, 1);
  const seal = (r = 0) => o(g.mark, s(g.seal), s(g.seal), r, COLORS.seal, "24%");
  const dot = (p: Pt, sx = 1, sy = 1) => o(p, s(g.dot) * sx, s(g.dot) * sy, 0, COLORS.dot);
  const hit = (x: number) => ({ x, y: g.rest.y + 0.03 * g.em });
  const peak = (x: number, h: number) => ({ x, y: g.rest.y - h * g.em });
  return [
    at(0, disc),
    at(3000, o(g.mark, 1, 1, -90), OUT),
    at(3560, seal(0)),
    at(6560, seal(0), INOUT),
    at(6960, dot(g.mark)),
    at(7030, dot(g.mark, 1.3, 0.7), UP),
    // Up and out of sight, then down onto the F.
    at(7280, dot(peak((g.mark.x + g.fx) / 2, 4.2), 0.85, 1.2), DOWN),
    at(7600, dot(hit(g.fx), 1.35, 0.65), UP),
    at(7780, dot(peak((g.fx + g.wx) / 2, 1.2)), DOWN),
    at(7960, dot(hit(g.wx), 1.35, 0.65), UP),
    at(8130, dot(peak((g.wx + g.rest.x) / 2, 0.7)), DOWN),
    at(8300, dot(hit(g.rest.x), 1.3, 0.7), UP),
    at(8390, dot(peak(g.rest.x, 0.12)), DOWN),
    at(8470, dot(g.rest, 1.12, 0.88)),
    at(8560, dot(g.rest)),
    at(10150, dot(g.rest)),
    at(10260, dot(g.rest, 1.25, 0.75), OUT),
    // Off the i once the letters have gone, then back to the crest's place, growing into the disc.
    at(10420, dot(peak(g.rest.x, 0.6), 0.9, 1.1), INOUT),
    at(10800, disc),
  ];
}

/** FiWpy's five letters: they pop up, give under each bounce, and sink away. */
export function letterFrames(g: Geometry, i: number): Frame[] {
  const t = (y: number, sx = 1, sy = 1): Keyframe => ({ transform: `translateY(${y}px) scale(${sx}, ${sy})` });
  const hide = t(1.3 * g.em, 0.9, 1.1);
  const s = 6980 + i * 50;
  // The F, the i and the W take the dot's landings; p and y only ripple.
  const hitAt = [7600, 8300, 7960, 8340, 8380][i];
  const amt = [0.16, 0.1, 0.16, 0.06, 0.06][i];
  return [
    at(0, hide),
    at(s, hide, OUT),
    at(s + 210, t(-0.3 * g.em, 0.92, 1.12), DOWN),
    at(s + 360, t(0, 1.14, 0.86)),
    at(s + 510, t(0)),
    at(hitAt - 50, t(0)),
    at(hitAt + 70, t(0, 1 + amt / 2, 1 - amt)),
    at(hitAt + 320, t(0)),
    at(9880 + i * 40, t(0), IN),
    at(10180 + i * 40, hide),
    at(ROUND_MS, hide),
  ];
}

/** Fade, lift and blur in; out the same way, for a part shown from `inAt` to `outAt`. */
export function showFrames(inAt: number, outAt: number, lift: number, grow = 1): Frame[] {
  const off: Keyframe = { opacity: 0, transform: `translateY(${lift}px) scale(${grow})`, filter: "blur(6px)" };
  const gone: Keyframe = { opacity: 0, transform: `translateY(${-lift / 2}px) scale(${grow})`, filter: "blur(4px)" };
  const on: Keyframe = { opacity: 1, transform: "translateY(0px) scale(1)", filter: "blur(0px)" };
  // From "gone" back to "off" happens while it is unseen, so the round joins up.
  return [
    ...(inAt > 0 ? [at(0, off)] : []),
    at(inAt, off, OUT),
    at(inAt + 520, on),
    at(outAt, on, IN),
    at(outAt + 340, gone),
    at(ROUND_MS, off),
  ];
}

/** Each part's [shown from, shown until, lift in stage ems, starting size]: the crest first, Timetable Studio, then FiWpy. */
export const PARTS = {
  crest: [0, 2760, 0.12, 0.84],
  crestName: [140, 2720, 0.32, 1],
  sealLetter: [3480, 6440, 0, 0.55],
  sealName: [3640, 6460, 0.32, 1],
} as const;
