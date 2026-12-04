import { useEffect, useId, useMemo, useRef, useState } from "react";
import "./search.css";
import { useBackClose } from "../native/back";
import { byGroup, flatOrder, isSearchKey, rank, step, wantsFind, type Hit } from "./search";

/** How long typing has to pause before the server is asked (students by name). */
const FIND_WAIT_MS = 250;

/**
 * The search box opened from the top bar or Ctrl/⌘K: type a page, a job ("student list",
 * "classroom", "leave"), a teacher, a class or a student, and Enter opens it.
 * A native modal <dialog>: the browser keeps focus inside, closes it on Esc and returns focus.
 */
export function SearchPalette({ open, onClose, items, find, onPick, placeholder = "Search pages, people and classes" }: {
  open: boolean;
  onClose: () => void;
  /** Everything known without asking the server (pages, actions, teachers, classes). */
  items: Hit[];
  /** Asked once typing pauses, for things too many to keep here (students). */
  find?: (q: string, signal: AbortSignal) => Promise<Hit[]>;
  onPick: (hit: Hit) => void;
  placeholder?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Hit[]>([]);
  const [looking, setLooking] = useState(false);
  const [at, setAt] = useState(0);
  const listId = useId();
  const titleId = useId();
  useBackClose(open, onClose);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) { setQ(""); setFound([]); setAt(0); d.showModal(); }
    if (!open && d.open) d.close();
  }, [open]);

  // Light dismiss where `closedby` is missing (Safari): press and release outside the box.
  useEffect(() => {
    const d = ref.current;
    if (!d || "closedBy" in HTMLDialogElement.prototype) return;
    const outside = (e: PointerEvent) => {
      const r = d.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressed = false;
    const down = (e: PointerEvent) => { pressed = outside(e); };
    const up = (e: PointerEvent) => { if (pressed && outside(e)) d.close(); };
    d.addEventListener("pointerdown", down);
    d.addEventListener("pointerup", up);
    return () => { d.removeEventListener("pointerdown", down); d.removeEventListener("pointerup", up); };
  }, []);

  useEffect(() => {
    if (!open || !find || !wantsFind(q)) { setFound([]); setLooking(false); return; }
    const stop = new AbortController();
    setLooking(true);
    const t = setTimeout(() => {
      find(q, stop.signal).then((h) => { if (!stop.signal.aborted) { setFound(h); setLooking(false); } },
        () => { if (!stop.signal.aborted) { setFound([]); setLooking(false); } });
    }, FIND_WAIT_MS);
    return () => { stop.abort(); clearTimeout(t); };
  }, [q, open, find]);

  const hits = useMemo(() => flatOrder([...rank(items, q, q ? 8 : 10), ...found]), [items, q, found]);
  useEffect(() => { setAt(hits.length ? 0 : -1); }, [hits.length, q]);

  const pick = (h: Hit | undefined) => {
    if (!h) return;
    ref.current?.close();
    onPick(h);
  };
  const optId = (i: number) => `${listId}-${i}`;
  let n = -1;

  return (
    <dialog ref={ref} className="search" aria-labelledby={titleId} onClose={onClose}
      {...({ closedby: "any" } as object)}>
      <h2 id={titleId} className="sr-only">Search</h2>
      <div className="search-field">
        <svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true"><circle cx="8" cy="8" r="5" /><path d="m11.8 11.8 3.7 3.7" /></svg>
        {/* type="text", not "search": in Chrome the first Esc in a search box only clears it, so the box stayed open. */}
        <input autoFocus type="text" inputMode="search" enterKeyHint="go" autoComplete="off" spellCheck={false}
          role="combobox" aria-expanded={hits.length > 0} aria-controls={listId} aria-autocomplete="list"
          aria-activedescendant={at >= 0 ? optId(at) : undefined} aria-label="Search" placeholder={placeholder}
          value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); pick(hits[at]); return; }
            if (["ArrowDown", "ArrowUp"].includes(e.key)) { e.preventDefault(); setAt((a) => step(a, hits.length, e.key)); }
          }} />
        <button type="button" className="search-close" onClick={() => ref.current?.close()}>Close</button>
      </div>
      <div id={listId} role="listbox" aria-label="Results" className="search-list">
        {byGroup(hits).map(([group, list]) => (
          <div key={group} role="group" aria-label={group} className="search-group">
            <div className="search-head" aria-hidden="true">{group}</div>
            {list.map((h) => {
              n += 1;
              const i = n;
              return (
                <div key={h.id} id={optId(i)} role="option" aria-selected={i === at} className="search-hit"
                  onPointerMove={() => { if (i !== at) setAt(i); }} onClick={() => pick(h)}>
                  <span className="search-label">{h.label}</span>
                  {h.sub && <span className="search-sub">{h.sub}</span>}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <p className="search-foot" role="status">
        {looking ? "Looking…" : hits.length === 0 ? (q ? `Nothing found for “${q.trim()}”.` : "") : q ? `${hits.length} found` : "Type to search"}
      </p>
    </dialog>
  );
}

/** Opens search on Ctrl+K / ⌘K anywhere in the app. */
export function useSearchKey(onOpen: () => void, enabled = true) {
  const cb = useRef(onOpen);
  cb.current = onOpen;
  useEffect(() => {
    if (!enabled) return;
    const key = (e: KeyboardEvent) => { if (isSearchKey(e)) { e.preventDefault(); cb.current(); } };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [enabled]);
}
