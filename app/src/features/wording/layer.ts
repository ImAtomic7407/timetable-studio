import { ATTRS, SKIP_SELECTOR, decide, type Index, type UiApp } from "./match";

/**
 * The text layer: swaps the saved words into the live screens as plain text.
 * It only ever sets `nodeValue` and the placeholder / title / aria-label
 * attributes (no markup, no other attribute), skips inputs and people's own
 * content, and remembers each line as built so a screen that draws the same
 * words again is swapped again and putting back always works.
 */

const HIDDEN_ATTR = "data-ui-hidden";

/** Where a piece of text is: the nearest app and page above it. */
export function placeOf(el: Element | null): { app: UiApp; place: string } | null {
  const a = el?.closest("[data-ui-app]");
  if (!a) return null;
  const p = el?.closest("[data-ui-place]");
  return { app: a.getAttribute("data-ui-app") as UiApp, place: p && a.contains(p) ? (p.getAttribute("data-ui-place") ?? "*") : "*" };
}

const textBuilt = new WeakMap<Text, string>();
const textWritten = new WeakMap<Text, string>();
const hiddenBy = new WeakMap<Text, Element>();
const attrBuilt = new WeakMap<Element, Map<string, string>>();
const attrWritten = new WeakMap<Element, Map<string, string>>();

/** Text inside these (or the studio's own box) is never reworded. */
export const isSkipped = (el: Element | null): boolean => !el || !!el.closest(SKIP_SELECTOR);
/** Attributes: a placeholder lives on an input, so only people's content and the box are skipped. */
const attrSkipped = (el: Element) => !!el.closest("[data-ui-skip],[contenteditable],script,style");

/** What a text node said as the screen built it (before our swap), if we have seen it. */
export function builtText(n: Text): string {
  return textWritten.has(n) && textWritten.get(n) === n.nodeValue ? (textBuilt.get(n) ?? n.nodeValue ?? "") : (n.nodeValue ?? "");
}
export function builtAttr(el: Element, name: string): string {
  const w = attrWritten.get(el)?.get(name);
  const cur = el.getAttribute(name) ?? "";
  return w !== undefined && w === cur ? (attrBuilt.get(el)?.get(name) ?? cur) : cur;
}

function clearHidden(n: Text) {
  const p = hiddenBy.get(n);
  if (p) { p.removeAttribute(HIDDEN_ATTR); hiddenBy.delete(n); }
}

/** A parent can be hidden whole only when this text is all that it shows. */
function aloneIn(n: Text): Element | null {
  const p = n.parentElement;
  if (!p || p.children.length > 0) return null;
  for (const c of Array.from(p.childNodes)) if (c !== n && c.nodeType === 3 && (c.nodeValue ?? "").trim()) return null;
  return p;
}

function applyText(n: Text, index: Index | null) {
  const el = n.parentElement;
  if (!el || isSkipped(el)) return;
  const here = placeOf(el);
  if (!here) return;
  const cur = n.nodeValue ?? "";
  const built = textWritten.has(n) && textWritten.get(n) === cur ? (textBuilt.get(n) ?? cur) : cur;
  const d = decide(built, here.app, here.place, index);
  if (d.kind === "same") {
    clearHidden(n);
    if (built !== cur) n.nodeValue = built;
    textWritten.delete(n); textBuilt.delete(n);
    return;
  }
  textBuilt.set(n, built);
  if (d.kind === "text") {
    clearHidden(n);
    if (d.value !== cur) n.nodeValue = d.value;
    textWritten.set(n, d.value);
    return;
  }
  const alone = aloneIn(n);
  if (alone) {
    alone.setAttribute(HIDDEN_ATTR, "");
    hiddenBy.set(n, alone);
    if (cur !== built) n.nodeValue = built;
    textWritten.delete(n);
  } else {
    if (cur !== "") n.nodeValue = "";
    textWritten.set(n, "");
  }
}

function applyAttrs(el: Element, index: Index | null) {
  if (attrSkipped(el)) return;
  const here = placeOf(el);
  if (!here) return;
  for (const name of ATTRS) {
    if (!el.hasAttribute(name)) continue;
    const cur = el.getAttribute(name) ?? "";
    const built = builtAttr(el, name);
    const d = decide(built, here.app, here.place, index);
    // A hidden line has no place to hide in an attribute: leave it as built.
    const next = d.kind === "text" ? d.value : built;
    if (d.kind === "text") {
      let b = attrBuilt.get(el); if (!b) attrBuilt.set(el, (b = new Map()));
      let w = attrWritten.get(el); if (!w) attrWritten.set(el, (w = new Map()));
      b.set(name, built); w.set(name, next);
    } else {
      attrBuilt.get(el)?.delete(name); attrWritten.get(el)?.delete(name);
    }
    if (next !== cur) el.setAttribute(name, next);
  }
}

function walk(root: Node, index: Index | null) {
  if (root.nodeType === 3) { applyText(root as Text, index); return; }
  if (root.nodeType !== 1) return;
  const el = root as Element;
  if (el.closest("[data-ui-skip],[contenteditable]")) return;
  applyAttrs(el, index);
  if (el.matches("input,textarea,select,script,style,noscript")) return;
  for (const c of Array.from(el.childNodes)) walk(c, index);
}

export type Layer = { refresh(): void; stop(): void };

/** Starts the layer over the whole page. `getIndex` is read at every pass, so a new list needs only `refresh()`. */
export function startLayer(getIndex: () => Index | null): Layer {
  const root = document.body;
  const obs = new MutationObserver((records) => {
    obs.disconnect(); // our own writes are not looked at again
    const index = getIndex();
    for (const r of records) {
      if (r.type === "characterData") walk(r.target, index);
      else if (r.type === "attributes") applyAttrs(r.target as Element, index);
      else for (const n of Array.from(r.addedNodes)) walk(n, index);
    }
    observe();
  });
  const observe = () => obs.observe(root, {
    childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: [...ATTRS],
  });
  const refresh = () => {
    obs.disconnect();
    walk(root, getIndex());
    observe();
  };
  refresh();
  return { refresh, stop: () => { obs.disconnect(); } };
}
