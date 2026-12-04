import type { Route } from "../store/store";

/**
 * A thing shown anywhere in the office (a student, a teacher) that opens its own card
 * over the page with one click. The card is a place too, so back closes it again.
 */
export type Thing = { kind: "student"; id: string } | { kind: "teacher"; id: string };

/**
 * Where someone is in the office: the page, what it is narrowed to (for example
 * `{ field: "<id>" }` shows that student field's column), and a card open over it.
 */
export type OfficePlace = { route: Route; focus?: Record<string, string>; thing?: Thing };

export const samePlace = (a: OfficePlace, b: OfficePlace) => JSON.stringify(a) === JSON.stringify(b);

/** Moving to another page closes the card and drops the narrowing. */
export const toRoute = (route: Route, focus?: Record<string, string>): OfficePlace => (focus ? { route, focus } : { route });
