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
  | "leave.cancel";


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

export type AuditQuery = { limit?: number; action?: string };

export function listAudit(query: AuditQuery = {}) {
  const limit = Math.min(Math.max(query.limit ?? 100, 1), 500);
  return prisma.auditLog.findMany({
    where: query.action ? { action: query.action } : undefined,
    orderBy: { createdAt: "desc" },
    take: limit,
  });
}
