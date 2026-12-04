import { prisma } from "../db/client.js";
import type { Prisma } from "@prisma/client";
import { log } from "../log/logger.js";

/**
 * The security trail. Append-only: nothing here ever updates or deletes a row.
 * Deliberately fire-and-forget-safe — a failure to write an audit row must
 * never break the action being audited, so writes are best-effort and swallow
 * their own errors (the action already succeeded; losing one log line is
 * preferable to failing a login because the log table hiccuped).
 *
 * `actorUserId` is the REAL actor even under impersonation, so "dev acted as
 * registrar" is always answerable.
 */

export type AuditAction =
  | "login"
  | "login_failed"
  | "logout"
  | "password_reset"
  | "impersonate_start"
  | "impersonate_stop"
  | "user_create"
  | "user_update"
  | "user_deactivate"
  | "role_create"
  | "role_update"
  | "role_delete"
  | "role_permissions_update"
  | "qr_login"
  | "qr_login_failed"
  | "qr_issue"
  | "qr_revoke"
  | "qr_view"
  | "timetable.create"
  | "timetable.cells"
  | "timetable.config"
  | "timetable.duplicate"
  | "timetable.importConfig"
  | "timetable.finalize"
  | "timetable.reopen"
  | "timetable.publish"
  | "timetable.delete"
  | "timetable.generate"
  | "attendance.mark"
  | "class_attendance.mark"
  | "class_attendance.wrong_code"
  | "library.bad_code"
  | "library.visit_cancelled"
  | "library.hours_given"
  | "library.day_fixed"
  | "students.bad_code"
  | "student.code_renewed"
  | "student.photo_set"
  | "student.photo_removed"
  | "attendance.clear"
  | "cover.settings"
  | "cover.assign"
  | "cover.release"
  | "cover.accept"
  | "cover.decline"
  | "cover.answer"
  | "password_change"
  | "attendance.settings"
  | "leave.request"
  | "leave.add"
  | "leave.approve"
  | "leave.decline"
  | "leave.cancel"
  | "material.create"
  | "material.update"
  | "material.replace"
  | "material.delete"
  | "notice.create"
  | "notice.update"
  | "notice.delete"
  | "homework.create"
  | "homework.update"
  | "homework.delete"
  | "teacher.delete"
  | "teacher.left"
  | "teacher.back"
  | "teacher.merge"
  | "teacher.link"
  | "face.enrol"
  | "face.revoke"
  | "face.device_add"
  | "face.device_revoke"
  | "face.settings"
  | "face.sync_full"
  | "face_login"
  | "face_login_failed"
  | "face_mark"
  | "face_mark_failed"
  | "face_login_register"
  | "face_login_register_refused"
  | "face_login_remove"
  | "face_login_device_remove"
  | "student.create"
  | "student.update"
  | "student.move"
  | "student.deactivate"
  | "student.reactivate"
  | "student.leave"
  | "student.passout"
  | "student.return"
  | "student.rollno"
  | "student.account"
  | "student.import"
  | "studentField.create"
  | "studentField.update"
  | "studentField.archive"
  | "studentField.restore"
  | "studentField.delete"
  | "membership.request"
  | "membership.confirm"
  | "membership.decline"
  | "membership.end"
  | "catalog.sync"
  | "fieldRequest.create"
  | "fieldRequest.close"
  | "fieldRequest.answer"
  | "doubt.pause"
  | "timetable.access"
  | "history.undo"
  | "ui_text_changed"
  | "ui_text_removed"
  | "notification_switch_changed";


export type AuditEntry = {
  action: AuditAction;
  actorUserId?: string | null;
  targetType?: string | null;
  targetId?: string | null;
  detail?: Prisma.InputJsonValue;
};

export async function recordAudit(entry: AuditEntry): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        action: entry.action,
        actorUserId: entry.actorUserId ?? null,
        targetType: entry.targetType ?? null,
        targetId: entry.targetId ?? null,
        detail: entry.detail,
      },
    });
  } catch (err) {
    // Best-effort: never let audit failure break the audited action — but a
    // missing audit row is exactly what the system log is for spotting.
    log.error("audit.write_failed", `Audit row "${entry.action}" could not be written`, err, {
      action: entry.action, actorUserId: entry.actorUserId, targetType: entry.targetType, targetId: entry.targetId,
    });
  }
}

export type AuditQuery = {
  limit?: number;
  /** One exact action, or a family ending in a dot, like "material." */
  action?: string;
  /** The id of the last row already shown: the next page starts just after it. */
  before?: string;
};

export type AuditRow = {
  id: string;
  action: string;
  actorUserId: string | null;
  actorName: string | null;
  targetType: string | null;
  targetId: string | null;
  detail: unknown;
  createdAt: Date;
};

/**
 * One page of the trail, newest first, with people's names filled in. Never the
 * whole log: at most 200 rows a call, and the next page is asked for with the
 * last row's id as `before`.
 */
export async function listAudit(query: AuditQuery = {}): Promise<AuditRow[]> {
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
  const family = query.action?.endsWith(".");
  const rows = await prisma.auditLog.findMany({
    where: query.action
      ? family ? { action: { startsWith: query.action } } : { action: query.action }
      : undefined,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit,
    ...(query.before ? { cursor: { id: query.before }, skip: 1 } : {}),
  });
  const ids = [...new Set(rows.map((r) => r.actorUserId).filter((x): x is string => !!x))];
  const people = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
  const nameOf = new Map(people.map((u) => [u.id, u.name]));
  return rows.map((r) => ({ ...r, actorName: r.actorUserId ? nameOf.get(r.actorUserId) ?? null : null }));
}
