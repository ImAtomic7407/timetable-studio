// The hour wheel's steps and how a scroll position or a key press becomes one.
import { GRANT_MAX, GRANT_STEP } from "./library";

/** 30, 60, … 2400 minutes: half an hour to 40 hours. */
export const WHEEL_STEPS: readonly number[] = Array.from({ length: GRANT_MAX / GRANT_STEP }, (_, i) => (i + 1) * GRANT_STEP);

const LAST = WHEEL_STEPS.length - 1;
const clampIndex = (i: number) => Math.min(LAST, Math.max(0, i));

/** The step nearest a scroll position, items `itemH` px tall. */
export function valueAt(scrollTop: number, itemH: number): number {
  if (!(itemH > 0)) return WHEEL_STEPS[0];
  return WHEEL_STEPS[clampIndex(Math.round(scrollTop / itemH))];
}

/** Where a value sits on the wheel (a value between steps rounds down). */
export function indexOf(minutes: number): number {
  return clampIndex(Math.floor(minutes / GRANT_STEP) - 1);
}

/** `by` steps up or down from `minutes`, never off either end. */
export function stepBy(minutes: number, by: number): number {
  return WHEEL_STEPS[clampIndex(indexOf(minutes) + by)];
}
