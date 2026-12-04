/** One line of the server's audit trail, as it comes over the wire. */
export type AuditRow = {
  id: string;
  action: string;
  actorUserId: string | null;
  actorName: string | null;
  targetType: string | null;
  targetId: string | null;
  detail: unknown;
  createdAt: string;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * A time in short plain words: "7 Oct · 3:25 pm", with the year when it is not
 * this year. Local time, no seconds; `stampFull` has the long form for a tooltip.
 */
export function stamp(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const hour = d.getHours() % 12 || 12;
  const minute = String(d.getMinutes()).padStart(2, "0");
  const year = d.getFullYear() === now.getFullYear() ? "" : ` ${d.getFullYear()}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${year} · ${hour}:${minute} ${d.getHours() < 12 ? "am" : "pm"}`;
}

export const stampFull = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString();
};

const LABELS: Record<string, string> = {
  login: "Signed in",
  login_failed: "Sign-in refused",
  logout: "Signed out",
  qr_login: "Signed in with a card",
  qr_login_failed: "Card refused",
  qr_issue: "Card issued",
  qr_revoke: "Card cancelled",
  password_reset: "Password reset",
  password_change: "Password changed",
  impersonate_start: "Started viewing as someone",
  impersonate_stop: "Stopped viewing as someone",
  user_create: "Account created",
  user_update: "Account changed",
  user_deactivate: "Account switched off",
  role_create: "Role created",
  role_update: "Role changed",
  role_delete: "Role deleted",
  role_permissions_update: "Role permissions changed",
  "timetable.create": "Timetable created",
  "timetable.cells": "Timetable edited",
  "timetable.config": "Timetable setup changed",
  "timetable.duplicate": "Timetable copied",
  "timetable.importConfig": "Setup brought in",
  "timetable.finalize": "Timetable finalised",
  "timetable.reopen": "Timetable reopened",
  "timetable.publish": "Timetable published",
  "timetable.delete": "Timetable deleted",
  "timetable.generate": "Timetable built",
  "attendance.mark": "Attendance marked",
  "attendance.clear": "Attendance cleared",
  "attendance.settings": "Attendance times changed",
  "class_attendance.mark": "Student mark changed",
  "leave.request": "Leave asked for",
  "leave.add": "Leave added",
  "leave.approve": "Leave approved",
  "leave.decline": "Leave declined",
  "leave.cancel": "Leave cancelled",
  "material.create": "Study material shared",
  "material.update": "Study material changed",
  "material.replace": "Study material file replaced",
  "material.delete": "Study material deleted",
  "student.create": "Student added",
  "student.update": "Student changed",
  "student.move": "Student moved",
  "student.deactivate": "Student made inactive",
  "student.reactivate": "Student made active again",
  "student.import": "Students added from a list",
  "notice.create": "Notice posted",
  "notice.update": "Notice changed",
  "notice.delete": "Notice removed",
  "homework.create": "Homework set",
  "homework.update": "Homework changed",
  "homework.delete": "Homework deleted",
};

export const actionLabel = (action: string) =>
  LABELS[action] ?? action.replace(/[._]/g, " ").replace(/^./, (c) => c.toUpperCase());

type Bag = Record<string, unknown>;
const bag = (d: unknown): Bag => (d && typeof d === "object" && !Array.isArray(d) ? (d as Bag) : {});
const text = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const list = (v: unknown) => (Array.isArray(v) ? v.map(text).filter(Boolean).join(", ") : "");
const quote = (s: string) => (s ? `“${s}”` : "");

/** The detail of an entry in plain words. */
export function describe(action: string, detail: unknown): string {
  const d = bag(detail);
  const title = quote(text(d.title));
  const file = text(d.fileName);
  const classes = list(d.classNames) || list(d.classIds);
  // A post of several files names them all; an entry from before that has one `fileName`.
  const names = list(d.fileNames);
  const n = typeof d.fileCount === "number" ? d.fileCount : Array.isArray(d.fileNames) ? d.fileNames.length : 0;
  const files = n ? `${n} file${n === 1 ? "" : "s"}` : "";
  switch (action) {
    case "material.create":
      return files
        ? `${title} shared ${files}${names ? ` (${names})` : ""}${classes ? ` for ${classes}` : ""}`
        : `${title}${file ? ` (${file})` : ""}${classes ? ` for ${classes}` : ""}`;
    case "material.update": return `${title}${files ? ` — ${files}${names ? ` (${names})` : ""}` : ""}${classes ? ` — now for ${classes}` : ""}`;
    case "material.replace": return `${title} — new file ${file}, version ${text(d.version)}${classes ? `, for ${classes}` : ""}`;
    case "material.delete": return `${title}${names ? ` (${names})` : file ? ` (${file})` : ""}${classes ? `, which was for ${classes}` : ""}`;
    case "notice.create": case "notice.update": case "notice.delete":
      return `${title}${text(d.to) ? ` for ${text(d.to)}` : ""}${d.byTeacher === true ? " (a teacher's notice)" : ""}`;
    case "homework.create": case "homework.update": case "homework.delete":
      return `${title} · ${text(d.className)} · ${text(d.subjectName)}${text(d.dueDate) ? `, due ${text(d.dueDate)}` : ""}`;
    case "student.import": return `${text(d.added)} added, ${text(d.skipped)} left out`;
    case "student.move": return `${text(d.name)} (${text(d.enrolmentNo)}): ${text(d.from)} → ${text(d.to)}`;
    case "student.create": case "student.update": case "student.deactivate": case "student.reactivate":
      return `${text(d.name)} (${text(d.enrolmentNo)})${text(d.place) ? `, ${text(d.place)}` : ""}`;
    default: {
      const parts = Object.entries(d)
        .filter(([, v]) => typeof v === "string" || typeof v === "number" || typeof v === "boolean")
        .map(([k, v]) => `${k}: ${String(v)}`);
      const out = parts.join(" · ");
      return out.length > 160 ? `${out.slice(0, 157)}…` : out;
    }
  }
}

/** Which actions each filter shows (a trailing dot means the whole family). */
export const AUDIT_FILTERS = [
  { key: "", label: "Everything" },
  { key: "material.", label: "Study material" },
  { key: "student.", label: "Students" },
  { key: "notice.", label: "Notices" },
  { key: "homework.", label: "Homework" },
  { key: "timetable.", label: "Timetables" },
  { key: "attendance.", label: "Attendance" },
  { key: "leave.", label: "Leave" },
  { key: "login", label: "Sign-ins" },
] as const;
