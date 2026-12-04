import { useEffect, useRef, type ReactNode } from "react";
import { useBackClose } from "../native/back";
import "./moreSheet.css";

export type MoreItem = { key: string; label: string; hint?: string; icon: ReactNode; active: boolean; count?: number };

/**
 * The "More" list of a phone bottom bar: a native dialog (focus, Escape and a tap on
 * the dark area close it) that slides up from the bottom. It takes its colours from
 * the app it sits in (`--x-*` names set on `.sapp` and `.tapp`).
 */
export function MoreSheet({ open, onClose, items, onPick, title = "More" }: {
  open: boolean; onClose: () => void; items: MoreItem[]; onPick: (key: string) => void; title?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useBackClose(open, onClose);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    else if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="x-sheet" aria-label={title}
      onClose={() => { if (open) onClose(); }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="x-sheet-in">
        <span className="x-grab" aria-hidden="true" />
        <ul>
          {items.map((it) => (
            <li key={it.key}>
              <button type="button" aria-current={it.active ? "page" : undefined} onClick={() => onPick(it.key)}>
                <span className="x-ic">{it.icon}</span>
                <span className="x-tx"><span className="x-lb">{it.label}</span>{it.hint && <small>{it.hint}</small>}</span>
                {!!it.count && <span className="x-cnt">{it.count}<span className="x-sr"> unread</span></span>}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </dialog>
  );
}
