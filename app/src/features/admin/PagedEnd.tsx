import type { usePaged } from "./usePaged";

type Paged = Pick<ReturnType<typeof usePaged>, "state" | "done" | "capped" | "end" | "more" | "retry"> & { items: unknown[] };

/** What sits under a list that fills itself: the watched end, and what to say while it waits or fails. */
export function PagedEnd({ list, nothing }: { list: Paged; nothing: string }) {
  const { items, state, done, capped, end, more, retry } = list;
  return (
    <div className="paged-end" aria-live="polite">
      {state === "error" && (
        <p className="muted">Could not load this. <button className="btn sm" onClick={retry}>Try again</button></p>
      )}
      {state === "loading" && <p className="muted">Loading…</p>}
      {state === "ready" && items.length === 0 && <p className="muted">{nothing}</p>}
      {state === "ready" && !done && capped && <button className="btn sm" onClick={more}>Show older</button>}
      {/* Reaching this asks for the next page; it is left out once the list is finished or waiting for a tap. */}
      {!done && !capped && state !== "error" && <span ref={end} className="paged-sentinel" aria-hidden="true" />}
    </div>
  );
}
