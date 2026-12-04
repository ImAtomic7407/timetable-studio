import type { STab } from "../features/studentApp/portal";

/** Which student-app tab each kind of notification opens. Library ones open Home, where the hours are. */
const STUDENT: Record<string, STab> = {
  "homework.posted": "homework",
  "notice.posted": "notices",
  "material.shared": "material",
  "attendance.present": "attendance",
  "doubt.answered": "doubts",
};

/** The student-app place a notification opens, or null when it opens nothing. */
export function placeFor(kind: string): STab | null {
  if (Object.hasOwn(STUDENT, kind)) return STUDENT[kind];
  if (kind.startsWith("library.")) return "home";
  return null;
}
