import { useCallback, useLayoutEffect, useRef, type UIEvent } from "react";

/** A CSS selector for an element that scrolls, from its class names; null when it has none. */
export function selectorFor(className: string): string | null {
  const names = className.trim().split(/\s+/).filter((n) => /^[A-Za-z_][\w-]*$/.test(n));
  return names.length ? "." + names.join(".") : null;
}

/** Where each tab was scrolled to: tab → (scrolling element's selector → distance from the top). */
export class ScrollMemory {
  private tabs = new Map<string, Map<string, number>>();
  record(tab: string, selector: string, top: number) {
    const m = this.tabs.get(tab) ?? new Map<string, number>();
    if (top > 0) m.set(selector, top); else m.delete(selector);
    this.tabs.set(tab, m);
  }
  get(tab: string): [string, number][] { return [...(this.tabs.get(tab) ?? [])]; }
  forget(tab: string) { this.tabs.delete(tab); }
}

const find = (root: Element, sel: string): Element | null => (root.matches(sel) ? root : root.querySelector(sel));

/**
 * Keeps each tab's scroll place: scroll events are noted as they happen, the place
 * comes back when the tab does, and tapping the tab you are on goes back to the top.
 * Works on the container that holds the screens (the screens scroll in their own panes).
 */
export function useScrollMemory(tab: string) {
  const mem = useRef(new ScrollMemory()).current;
  const box = useRef<HTMLElement | null>(null);
  const now = useRef(tab);
  now.current = tab;

  const onScrollCapture = useCallback((e: UIEvent<HTMLElement>) => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    const sel = selectorFor(t.getAttribute("class") ?? "");
    if (sel) mem.record(now.current, sel, t.scrollTop);
  }, [mem]);

  useLayoutEffect(() => {
    const root = box.current;
    if (!root) return;
    const put = () => { for (const [sel, top] of mem.get(tab)) { const el = find(root, sel); if (el) el.scrollTop = top; } };
    put();
    const f = requestAnimationFrame(put); // a screen that fills in a moment later
    return () => cancelAnimationFrame(f);
  }, [tab, mem]);

  /** The tab you are on was tapped again. */
  const toTop = useCallback(() => {
    const root = box.current;
    if (!root) return;
    const smooth = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    const behavior: ScrollBehavior = smooth ? "smooth" : "auto";
    for (const [sel] of mem.get(now.current)) find(root, sel)?.scrollTo({ top: 0, behavior });
    if (root.scrollTop > 0) root.scrollTo({ top: 0, behavior });
    mem.forget(now.current);
  }, [mem]);

  return { box, onScrollCapture, toTop };
}
