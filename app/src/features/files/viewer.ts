/** What a key does in the picture viewer: step to another picture (`go` = its place), close, or nothing. */
export function viewerKey(key: string, index: number, count: number): { go: number } | { close: true } | null {
  if (key === "Escape") return { close: true };
  if (key === "ArrowRight" && index < count - 1) return { go: index + 1 };
  if (key === "ArrowLeft" && index > 0) return { go: index - 1 };
  return null;
}

/** A finger drag long enough and flat enough to turn the page. */
const SWIPE_MIN = 60;

/**
 * Where a finger drag leads: `dx`/`dy` are how far the finger moved. Left shows the next picture, right the
 * one before; a short drag, a mostly downward one, or one past either end leaves the picture where it is.
 */
export function swipeStep(dx: number, dy: number, index: number, count: number): number {
  if (Math.abs(dx) < SWIPE_MIN || Math.abs(dy) > Math.abs(dx) / 2) return index;
  if (dx < 0) return index < count - 1 ? index + 1 : index;
  return index > 0 ? index - 1 : index;
}
