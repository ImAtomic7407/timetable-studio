import { useCallback, useEffect, useRef, useState } from "react";

/** Rows asked for at a time. Small, so a page opens at once and the server does little work. */
export const PAGE = 50;
/** After this many rows the list stops filling itself and waits for a tap, so a long scroll never builds a huge page. */
const SELF_FILL_LIMIT = 500;

/**
 * A list that fills itself a page at a time as the end comes into view.
 * `load` gets the id of the last row shown (nothing for the first page) and
 * returns the next rows; a page shorter than PAGE means the list is finished.
 * Change `deps` (a filter, a search) and it starts again from the top; an
 * answer to an older question is thrown away.
 */
export function usePaged<T extends { id: string; cursor?: string }>(load: (before?: string) => Promise<T[]>, deps: readonly unknown[]) {
  const [items, setItems] = useState<T[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [done, setDone] = useState(false);

  const turn = useRef(0);
  const busy = useRef(false);
  const loadRef = useRef(load);
  loadRef.current = load;
  const last = useRef<string | undefined>(undefined);
  last.current = items.at(-1)?.cursor ?? items.at(-1)?.id;

  const fetchPage = useCallback(async (fresh: boolean) => {
    if (busy.current && !fresh) return;
    const mine = fresh ? ++turn.current : turn.current;
    busy.current = true;
    setState("loading");
    try {
      const rows = await loadRef.current(fresh ? undefined : last.current);
      if (mine !== turn.current) return;
      setItems((prev) => (fresh ? rows : [...prev, ...rows]));
      setDone(rows.length < PAGE);
      setState("ready");
    } catch {
      if (mine === turn.current) setState("error");
    } finally {
      if (mine === turn.current) busy.current = false;
    }
  }, []);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setItems([]); setDone(false); void fetchPage(true); }, deps);

  const observer = useRef<IntersectionObserver | null>(null);
  const node = useRef<HTMLElement | null>(null);
  const capped = items.length >= SELF_FILL_LIMIT;

  /** Put this on the element after the last row: reaching it asks for the next page. */
  const end = useCallback((el: HTMLElement | null) => {
    observer.current?.disconnect();
    node.current = el;
    if (!el) return;
    observer.current = new IntersectionObserver((hits) => {
      if (hits[0]?.isIntersecting) void fetchPage(false);
    }, { rootMargin: "300px" });
    observer.current.observe(el);
  }, [fetchPage]);

  // Still in view after a page arrived (a tall screen): look again, so it keeps filling.
  useEffect(() => {
    if (state !== "ready" || done || capped || !node.current || !observer.current) return;
    observer.current.unobserve(node.current);
    observer.current.observe(node.current);
  }, [items.length, state, done, capped]);

  return {
    items, state, done, capped, end,
    more: () => fetchPage(false),
    retry: () => fetchPage(items.length === 0),
    /** Swap one loaded row for its new version without disturbing the rest or the scroll. */
    replace: (row: T) => setItems((prev) => prev.map((r) => (r.id === row.id ? row : r))),
    remove: (id: string) => setItems((prev) => prev.filter((r) => r.id !== id)),
    /** Start again from the top (after a change made elsewhere). */
    reload: () => { setItems([]); setDone(false); void fetchPage(true); },
  };
}
