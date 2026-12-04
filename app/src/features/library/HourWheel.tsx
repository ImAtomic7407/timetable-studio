import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type Ref } from "react";
import { durationText } from "@core";
import { GRANT_MAX, GRANT_STEP } from "./library";
import { WHEEL_STEPS, indexOf, stepBy, valueAt } from "./wheel";

/** How many steps from the middle still show (the rest fade out). */
const DEPTH = 3;

/**
 * The wheel as drawn: one spin button holding every step. Only the one in the
 * middle is the value; the others are pictures of the steps around it.
 */
export function HourWheelView({ value, label, listRef, onScroll, onKeyDown, onPick }: {
  value: number;
  label: string;
  listRef?: Ref<HTMLDivElement>;
  onScroll?: () => void;
  onKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void;
  onPick?: (minutes: number) => void;
}) {
  const at = indexOf(value);
  return (
    <div className="hw">
      <div
        className="hw-list"
        ref={listRef}
        role="spinbutton"
        tabIndex={0}
        aria-label={label}
        aria-valuenow={value}
        aria-valuemin={GRANT_STEP}
        aria-valuemax={GRANT_MAX}
        aria-valuetext={durationText(value)}
        onScroll={onScroll}
        onKeyDown={onKeyDown}
      >
        {WHEEL_STEPS.map((v, i) => {
          const d = Math.abs(i - at);
          return (
            <div key={v} className={`hw-step${d === 0 ? " on" : ""}`} aria-hidden="true"
              style={{ ["--d" as string]: Math.min(d, DEPTH) }} onClick={() => onPick?.(v)}>
              {durationText(v)}
            </div>
          );
        })}
      </div>
      <span className="hw-lens" aria-hidden="true" />
    </div>
  );
}

const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * A snapping scroll wheel for an amount of library hours. Scroll, drag, tap a
 * step, or use the keys: arrows ±½ h, Page Up/Down ±2 h, Home/End.
 */
export function HourWheel({ value, onChange, label }: { value: number; onChange: (minutes: number) => void; label: string }) {
  const list = useRef<HTMLDivElement>(null);
  const frame = useRef(0);
  const stepH = () => (list.current?.firstElementChild as HTMLElement | null)?.offsetHeight ?? 0;

  const scrollTo = (minutes: number, smooth: boolean) => {
    const el = list.current;
    if (el) el.scrollTo({ top: indexOf(minutes) * stepH(), behavior: smooth && !reduced() ? "smooth" : "auto" });
  };

  // Opens on the value it was given.
  useLayoutEffect(() => { scrollTo(value, false); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // A value set from outside (keys, a tap) moves the wheel; one the wheel set itself does not.
  useEffect(() => {
    const el = list.current;
    if (el && valueAt(el.scrollTop, stepH()) !== value) scrollTo(value, true);
  }, [value]);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const onScroll = () => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const el = list.current;
      if (!el) return;
      const v = valueAt(el.scrollTop, stepH());
      if (v !== value) onChange(v);
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const to = e.key === "ArrowDown" || e.key === "ArrowRight" ? stepBy(value, 1)
      : e.key === "ArrowUp" || e.key === "ArrowLeft" ? stepBy(value, -1)
      : e.key === "PageDown" ? stepBy(value, 4)
      : e.key === "PageUp" ? stepBy(value, -4)
      : e.key === "Home" ? WHEEL_STEPS[0]
      : e.key === "End" ? WHEEL_STEPS[WHEEL_STEPS.length - 1]
      : null;
    if (to === null) return;
    e.preventDefault();
    if (to !== value) onChange(to);
  };

  return <HourWheelView value={value} label={label} listRef={list} onScroll={onScroll} onKeyDown={onKeyDown} onPick={onChange} />;
}
