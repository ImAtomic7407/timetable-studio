import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useBackClose } from "../native/back";

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Modal({
  title, subtitle, children, footer, onClose, sticky = false,
}: {
  title: string; subtitle?: string; children: ReactNode; footer: ReactNode; onClose: () => void;
  /** Esc and a tap outside do not close it: for something shown only once, where closing by accident loses it. */
  sticky?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  // The phone's back button closes the dialog before it moves the page behind (a sticky one stays).
  useBackClose(true, () => { if (!sticky) onClose(); });

  useEffect(() => {
    const esc = (e: globalThis.KeyboardEvent) => e.key === "Escape" && !sticky && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose, sticky]);

  // Focus moves into the dialog when it opens and back to where it was when it closes.
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!box.current?.contains(document.activeElement)) {
      box.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    }
    return () => before?.focus();
  }, []);

  /** Tab and Shift-Tab go round the dialog rather than out into the page behind it. */
  const trap = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab" || !box.current) return;
    const items = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  // Drawn at the top of the page, so no parent's layout (a sticky bar, a container) can trap it.
  return createPortal(
    <div className="scrim" role="dialog" aria-modal="true" aria-label={title}
         onMouseDown={(e) => e.target === e.currentTarget && !sticky && onClose()}>
      <div className="modal" ref={box} onKeyDown={trap}>
        <header>
          <h2>{title}</h2>
          {subtitle && <p className="sub">{subtitle}</p>}
        </header>
        <div className="body">{children}</div>
        <footer>{footer}</footer>
      </div>
    </div>,
    document.body,
  );
}
