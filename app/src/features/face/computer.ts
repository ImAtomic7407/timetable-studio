/**
 * Face sign-in and face registration are offered on computers and laptops only.
 * This is a screen rule, not a security rule: the server decides who gets in
 * whatever device asks. A phone or tablet is told apart by what it says it is
 * and by how it is pointed at (a finger, not a mouse).
 */
export type DeviceHints = {
  userAgent: string;
  /** navigator.maxTouchPoints */
  maxTouchPoints: number;
  /** matchMedia("(pointer: coarse)") */
  coarsePointer: boolean;
  /** matchMedia("(any-pointer: fine)"): a mouse or trackpad is attached. */
  finePointerAvailable: boolean;
};

const HANDHELD = /Android|iPhone|iPad|iPod|Mobile|Tablet|Silk|Kindle|PlayBook|BlackBerry|Opera Mini/i;

export function isComputer(h: DeviceHints): boolean {
  if (HANDHELD.test(h.userAgent)) return false;
  // iPadOS asks for the desktop site and calls itself a Mac, but a Mac has no touch screen.
  if (/Macintosh/.test(h.userAgent) && h.maxTouchPoints > 1) return false;
  // Touch only, nothing to point with: a tablet however it introduces itself.
  if (h.coarsePointer && !h.finePointerAvailable) return false;
  return true;
}

export function readDeviceHints(): DeviceHints {
  const match = (q: string) => (typeof matchMedia === "function" ? matchMedia(q).matches : false);
  return {
    userAgent: typeof navigator === "undefined" ? "" : navigator.userAgent,
    maxTouchPoints: typeof navigator === "undefined" ? 0 : navigator.maxTouchPoints || 0,
    coarsePointer: match("(pointer: coarse)"),
    finePointerAvailable: match("(any-pointer: fine)"),
  };
}

export const onThisComputer = (): boolean => isComputer(readDeviceHints());
