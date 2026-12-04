/**
 * The parts of a student's page and which one is in view, kept out of the
 * screen so the rules can be checked without a browser.
 */

export type SectionId = "overview" | "attendance" | "library" | "details" | "clubs" | "classes";
export type ProfileSection = { id: SectionId; label: string };

const ALL: ProfileSection[] = [
  { id: "overview", label: "Overview" },
  { id: "attendance", label: "Attendance" },
  { id: "library", label: "Library" },
  { id: "details", label: "Details" },
  { id: "clubs", label: "Clubs" },
  { id: "classes", label: "Classes" },
];

/**
 * The parts this reader gets, in reading order. Attendance needs
 * `attendance.records`, Library needs `library.desk` or `library.hours`;
 * Clubs only when the student is in a club or asked to join one.
 */
export function profileSections(can: { attendance: boolean; library: boolean; clubs: boolean }): ProfileSection[] {
  return ALL.filter((s) =>
    (s.id !== "attendance" || can.attendance) && (s.id !== "library" || can.library) && (s.id !== "clubs" || can.clubs));
}

/** The element id of a part on the page. */
export const sectionDomId = (id: SectionId | string) => `spp-${id}`;

/**
 * The part in view: the last one whose top has reached `scrollTop` (a pixel of
 * slack for rounding). Two parts side by side share a top; the earlier one wins.
 * At the very end of the page the last part wins, even if it is too short to
 * reach the top.
 */
export function activeSection(tops: { id: string; top: number }[], scrollTop: number, atEnd = false): string {
  if (!tops.length) return "";
  if (atEnd) return tops[tops.length - 1].id;
  let best = tops[0];
  for (const t of tops) if (t.top <= scrollTop + 1 && t.top > best.top) best = t;
  return best.id;
}
