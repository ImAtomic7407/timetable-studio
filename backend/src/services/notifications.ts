import { prisma } from "../db/client.js";
import { NotFoundError } from "./errors.js";
import { announce } from "./live.js";
import { cached } from "../cache/index.js";

/**
 * In-app notifications: a short line for one person, with the page it is
 * about. They are checked in the background by the app (the bell); nothing is
 * sent outside the system.
 */

export type { NotificationKind } from "./notificationKinds.js";
import { KINDS, mutable, type NotificationKind } from "./notificationKinds.js";

export type NewNotification = {
  kind: NotificationKind;
  title: string;
  body?: string;
  link?: string;
  subjectId?: string;
};

export type NotificationOut = {
  id: string;
  kind: string;
  title: string;
  body: string;
  link: string | null;
  /** What the notice is about (a cover, a leave request …), so a screen can open that one thing. */
  subjectId: string | null;
  read: boolean;
  createdAt: string;
};

/**
 * Send one notification to each of `userIds` (duplicates and blanks dropped),
 * unless the college switched this kind off (Management › Notifications) or a
 * person switched its category off for themselves (Settings). Sign-in and
 * security always go.
 */
export async function notify(userIds: (string | null | undefined)[], n: NewNotification) {
  let ids = [...new Set(userIds.filter((x): x is string => !!x))];
  if (!ids.length) return;
  const sw = await prisma.notificationSwitch.findUnique({ where: { kind: n.kind } });
  if (sw && !sw.on) return;
  const category = KINDS[n.kind].category;
  if (mutable(category)) {
    const muted = await prisma.notificationMute.findMany({ where: { category, userId: { in: ids } }, select: { userId: true } });
    const off = new Set(muted.map((m) => m.userId));
    ids = ids.filter((id) => !off.has(id));
    if (!ids.length) return;
  }
  await prisma.notification.createMany({
    data: ids.map((userId) => ({
      userId,
      kind: n.kind,
      title: n.title,
      body: n.body ?? "",
      link: n.link ?? null,
      subjectId: n.subjectId ?? null,
    })),
  });
  announce(["notifications"], ids);
}

/**
 * A line the system writes into a teacher's conversation with the office when
 * something about their day changes — a cover given or taken back, leave
 * asked for, answered or cancelled — so the Messages page tells the whole story,
 * not only what people typed. `by` is who acted: the teacher's own account for
 * their requests (the office sees it as new), an office account otherwise (the
 * teacher sees it as new).
 */
export async function noteInThread(
  threadUserIds: (string | null | undefined)[],
  body: string,
  by: string | null | undefined,
  coverId?: string,
) {
  const ids = [...new Set(threadUserIds.filter((x): x is string => !!x))];
  if (!ids.length) return;
  await prisma.message.createMany({
    data: ids.map((threadUserId) => ({ threadUserId, authorUserId: by ?? null, kind: "notice", body, coverId: coverId ?? null })),
  });
  announce(["messages"]);
}

/** Everyone active whose role holds `permission` — e.g. who answers leave. */
export async function usersWith(permission: string): Promise<string[]> {
  const users = await prisma.user.findMany({
    where: { isActive: true, role: { permissions: { some: { permissionKey: permission } } } },
    select: { id: true },
  });
  return users.map((u) => u.id);
}

/**
 * Mark read, for everyone, what is about `subjectId` — once one registrar has
 * answered a request, it is no longer waiting in the others' lists either.
 */
export async function settle(subjectId: string, kind?: NotificationKind) {
  await prisma.notification.updateMany({
    where: { subjectId, readAt: null, ...(kind ? { kind } : {}) },
    data: { readAt: new Date() },
  });
}

const out = (n: { id: string; kind: string; title: string; body: string; link: string | null; subjectId: string | null; readAt: Date | null; createdAt: Date }): NotificationOut => ({
  id: n.id,
  kind: n.kind,
  title: n.title,
  body: n.body,
  link: n.link,
  subjectId: n.subjectId,
  read: !!n.readAt,
  createdAt: n.createdAt.toISOString(),
});

/** The latest notifications for one person, and how many are unread. */
export async function listFor(userId: string, limit = 30) {
  // Read every few seconds by every open page: cached per person (any Notification write clears it).
  return cached(`notifications:${userId}:${limit}`, () => readFor(userId, limit));
}

async function readFor(userId: string, limit: number) {
  const [items, unread] = await Promise.all([
    prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: limit }),
    prisma.notification.count({ where: { userId, readAt: null } }),
  ]);
  return { unread, items: items.map(out) };
}

export async function markRead(userId: string, id: string) {
  const r = await prisma.notification.updateMany({ where: { id, userId, readAt: null }, data: { readAt: new Date() } });
  if (!r.count && !(await prisma.notification.findFirst({ where: { id, userId } }))) throw new NotFoundError("Notification", id);
  return listFor(userId);
}

export async function markAllRead(userId: string) {
  await prisma.notification.updateMany({ where: { userId, readAt: null }, data: { readAt: new Date() } });
  return listFor(userId);
}
