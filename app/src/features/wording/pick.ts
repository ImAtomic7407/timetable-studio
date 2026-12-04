import { ATTRS, squeeze } from "./match";
import { builtAttr, builtText, isSkipped, placeOf } from "./layer";
import type { Target } from "./WordBox";

/** The line of words under a pointer, as the edit box needs it; null when there is none to change. */
export function pickAt(x: number, y: number, hit: EventTarget | null): { target: Target; mark: Element } | null {
  const el = hit instanceof Element ? hit : null;
  if (!el || el.closest("[data-ui-studio]")) return null;

  // Words drawn in the page.
  const node = textNodeAt(x, y) ?? ownText(el);
  if (node) {
    const parent = node.parentElement;
    const here = placeOf(parent);
    const original = squeeze(builtText(node));
    if (parent && here && original && !isSkipped(parent)) return { target: { ...here, original, at: { x, y } }, mark: parent };
  }

  // Else a placeholder, tooltip or screen-reader name on what was hit.
  const holder = el.closest(ATTRS.map((a) => `[${a}]`).join(","));
  if (holder && !holder.closest("[data-ui-skip],[contenteditable]")) {
    const here = placeOf(holder);
    for (const a of ATTRS) {
      const v = squeeze(holder.hasAttribute(a) ? builtAttr(holder, a) : "");
      if (here && v) return { target: { ...here, original: v, at: { x, y } }, mark: holder };
    }
  }
  return null;
}

function textNodeAt(x: number, y: number): Text | null {
  const d = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  const n = d.caretPositionFromPoint?.(x, y)?.offsetNode ?? d.caretRangeFromPoint?.(x, y)?.startContainer ?? null;
  if (!n || n.nodeType !== 3 || !(n.nodeValue ?? "").trim()) return null;
  // The caret lands on the nearest text; only take it when the pointer is really over it.
  const r = document.createRange();
  r.selectNodeContents(n);
  for (const b of Array.from(r.getClientRects())) {
    if (x >= b.left - 3 && x <= b.right + 3 && y >= b.top - 3 && y <= b.bottom + 3) return n as Text;
  }
  return null;
}

function ownText(el: Element): Text | null {
  for (const c of Array.from(el.childNodes)) if (c.nodeType === 3 && (c.nodeValue ?? "").trim()) return c as Text;
  return null;
}
