/**
 * Every kind of notification the system sends, in one table: the category a
 * person can switch off in Settings, who it can reach, and what the admin's
 * switch on Management › Notifications calls it. `notify()`, the admin page
 * and every Settings screen read this table, so they never disagree.
 */

export type Category = "homework" | "notices" | "material" | "attendance" | "library" | "leave" | "messages" | "security";
export type Audience = "student" | "teacher" | "office";

export type NotificationKind =
  | "leave.requested"
  | "leave.approved"
  | "leave.declined"
  | "leave.cancelled"
  | "leave.added"
  | "cover.assigned"
  | "cover.released"
  | "cover.declined"
  | "cover.kept"
  | "message.toOffice"
  | "message.toTeacher"
  | "faceLogin.registered"
  | "faceLogin.registeredByAdmin"
  | "faceLogin.clash"
  | "faceLogin.removed"
  | "homework.posted"
  | "notice.posted"
  | "material.shared"
  | "attendance.present"
  | "library.given"
  | "library.counted"
  | "library.done"
  | "library.cancelled"
  | "doubt.asked"
  | "doubt.answered";

/** In the order Settings and the admin page list them. Sign-in and security always reach the person. */
export const CATEGORIES: { key: Category; label: string; mutable: boolean }[] = [
  { key: "homework", label: "Homework", mutable: true },
  { key: "notices", label: "Notices", mutable: true },
  { key: "material", label: "Study material", mutable: true },
  { key: "attendance", label: "Attendance", mutable: true },
  { key: "library", label: "Library hours", mutable: true },
  { key: "leave", label: "Leave and cover", mutable: true },
  { key: "messages", label: "Messages and doubts", mutable: true },
  { key: "security", label: "Sign-in and security", mutable: false },
];

export const KINDS: Record<NotificationKind, { category: Category; for: Audience[]; label: string }> = {
  "leave.requested": { category: "leave", for: ["office"], label: "A teacher asks for leave" },
  "leave.approved": { category: "leave", for: ["teacher"], label: "Leave approved" },
  "leave.declined": { category: "leave", for: ["teacher"], label: "Leave declined" },
  "leave.cancelled": { category: "leave", for: ["teacher", "office"], label: "Leave cancelled" },
  "leave.added": { category: "leave", for: ["teacher"], label: "The office adds leave for a teacher" },
  "cover.assigned": { category: "leave", for: ["teacher"], label: "A cover is given" },
  "cover.released": { category: "leave", for: ["teacher"], label: "A cover is taken back" },
  "cover.declined": { category: "leave", for: ["office"], label: "A teacher cannot take a cover" },
  "cover.kept": { category: "leave", for: ["office"], label: "A teacher keeps a cover" },
  "message.toOffice": { category: "messages", for: ["office"], label: "A teacher writes to the office" },
  "message.toTeacher": { category: "messages", for: ["teacher"], label: "The office writes to a teacher" },
  "faceLogin.registered": { category: "security", for: ["office", "teacher"], label: "Face sign-in registered" },
  "faceLogin.registeredByAdmin": { category: "security", for: ["office", "teacher"], label: "Face sign-in registered by an administrator" },
  "faceLogin.clash": { category: "security", for: ["office"], label: "A face matches another person's" },
  "faceLogin.removed": { category: "security", for: ["office", "teacher"], label: "Face sign-in removed" },
  "homework.posted": { category: "homework", for: ["student"], label: "Homework set for a class" },
  "notice.posted": { category: "notices", for: ["student", "teacher", "office"], label: "A notice is posted" },
  "material.shared": { category: "material", for: ["student"], label: "New study material" },
  "attendance.present": { category: "attendance", for: ["student"], label: "Marked present in a class" },
  "library.given": { category: "library", for: ["student"], label: "Library hours added" },
  "library.counted": { category: "library", for: ["student"], label: "Library time counted" },
  "library.done": { category: "library", for: ["student"], label: "Library hours for the month done" },
  "library.cancelled": { category: "library", for: ["student"], label: "A library visit not counted" },
  "doubt.asked": { category: "messages", for: ["teacher"], label: "A student asks a doubt" },
  "doubt.answered": { category: "messages", for: ["student"], label: "A doubt is answered" },
};

export const isKind = (k: string): k is NotificationKind => Object.hasOwn(KINDS, k);
export const isCategory = (c: string): c is Category => CATEGORIES.some((x) => x.key === c);
export const mutable = (c: Category) => CATEGORIES.find((x) => x.key === c)?.mutable ?? false;
