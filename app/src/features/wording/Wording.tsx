import { useCallback, useEffect, useRef, useState } from "react";
import { useStore } from "../../store/store";
import { useLive } from "../../data/api/live";
import { fetchEditsWords, loadChanges } from "./api";
import { startLayer, type Layer } from "./layer";
import { buildIndex, type Change, type Index } from "./match";
import { pickAt } from "./pick";
import { EditWordsButton } from "./EditWordsButton";
import { WordBox, type Target } from "./WordBox";
import "./wording.css";

/** Words saved by the owner, shared with the Words page so it reads the same list. */
let latest: Change[] = [];
const watchers = new Set<() => void>();
export const savedWords = () => latest;
export const watchSavedWords = (fn: () => void) => { watchers.add(fn); return () => { watchers.delete(fn); }; };
export async function reloadWords(): Promise<void> {
  try { latest = await loadChanges(); } catch { /* no server (demo): screens stay as built */ return; }
  watchers.forEach((f) => f());
}

/**
 * Mounted once. Reads the saved words, starts the text layer over every screen, and,
 * for someone who may change words, offers "Edit words": click a line, change it.
 */
export function Wording() {
  const { currentUser } = useStore();
  const who = currentUser?.username ?? null;
  const index = useRef<Index | null>(null);
  const layer = useRef<Layer | null>(null);
  const [allowed, setAllowed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [box, setBox] = useState<Target | null>(null);
  const boxOpen = useRef(false);
  boxOpen.current = box !== null;
  const [, bump] = useState(0);

  const apply = useCallback(() => { index.current = buildIndex(latest); bump((n) => n + 1); layer.current?.refresh(); }, []);

  useEffect(() => { layer.current = startLayer(() => index.current); return () => layer.current?.stop(); }, []);
  useEffect(() => watchSavedWords(apply), [apply]);
  useEffect(() => { void reloadWords(); }, [who]);
  useLive(["ui-text"], () => { void reloadWords(); });

  useEffect(() => {
    let live = true;
    setEditing(false); setBox(null);
    if (!who) { setAllowed(false); return; }
    void fetchEditsWords().then((ok) => { if (live) setAllowed(ok); });
    return () => { live = false; };
  }, [who]);

  // Edit mode: outline what is under the pointer; catch clicks so buttons and links do nothing.
  useEffect(() => {
    if (!allowed || !editing) return;
    document.documentElement.setAttribute("data-ui-editing", "");
    let marked: Element | null = null;
    let frame = 0;
    const unmark = () => { marked?.removeAttribute("data-ui-hover"); marked = null; };
    const move = (e: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const hit = pickAt(e.clientX, e.clientY, e.target);
        unmark();
        if (hit) { marked = hit.mark; marked.setAttribute("data-ui-hover", ""); }
      });
    };
    const click = (e: MouseEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (t?.closest("[data-ui-studio]")) return;
      e.preventDefault(); e.stopPropagation();
      const hit = pickAt(e.clientX, e.clientY, e.target);
      if (hit) setBox(hit.target);
    };
    const stop = (e: Event) => { if (!(e.target instanceof Element && e.target.closest("[data-ui-studio]"))) { e.preventDefault(); e.stopPropagation(); } };
    // Esc closes the box first; with no box open it leaves edit mode.
    const key = (e: KeyboardEvent) => { if (e.key !== "Escape") return; if (boxOpen.current) setBox(null); else setEditing(false); };
    document.addEventListener("pointermove", move, true);
    document.addEventListener("click", click, true);
    document.addEventListener("auxclick", stop, true);
    document.addEventListener("submit", stop, true);
    window.addEventListener("keydown", key);
    return () => {
      cancelAnimationFrame(frame); unmark();
      document.documentElement.removeAttribute("data-ui-editing");
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("click", click, true);
      document.removeEventListener("auxclick", stop, true);
      document.removeEventListener("submit", stop, true);
      window.removeEventListener("keydown", key);
    };
  }, [allowed, editing]);

  if (!allowed) return null;
  return (
    <>
      <EditWordsButton allowed editing={editing} onToggle={() => { setEditing((v) => !v); setBox(null); }} />
      {box && <WordBox key={`${box.app}|${box.place}|${box.original}`} target={box} index={index.current} onClose={() => setBox(null)} onChanged={reloadWords} />}
    </>
  );
}
