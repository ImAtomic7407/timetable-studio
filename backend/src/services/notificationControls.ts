import { prisma } from "../db/client.js";
import { NotFoundError, ValidationError } from "./errors.js";
import { announce } from "./live.js";
import { recordAudit } from "./audit.js";
import { CATEGORIES, KINDS, isCategory, isKind, mutable, type Audience, type Category, type NotificationKind } from "./notificationKinds.js";

/**
 * Who decides which notifications go out: the college switches a kind off for
 * everyone (Management › Notifications, `notifications.manage`), and each
 * person switches a whole category off for themself (Settings). Sign-in and
 * security can be switched off by neither.
 */

export type KindLine = { kind: NotificationKind; label: string; for: Audience[]; on: boolean };
export type CategoryLine = { key: Category; label: string; mutable: boolean; kinds: KindLine[] };

async function offKinds(): Promise<Set<string>> {
  const rows = await prisma.notificationSwitch.findMany({ where: { on: false }, select: { kind: true } });
  return new Set(rows.map((r) => r.kind));
}

function lines(off: Set<string>, audience?: Audience): CategoryLine[] {
  return CATEGORIES.map((c) => ({
    key: c.key,
    label: c.label,
    mutable: c.mutable,
    kinds: (Object.keys(KINDS) as NotificationKind[])
      .filter((k) => KINDS[k].category === c.key && (!audience || KINDS[k].for.includes(audience)))
      .map((k) => ({ kind: k, label: KINDS[k].label, for: KINDS[k].for, on: !off.has(k) })),
  })).filter((c) => c.kinds.length);
}

/** Which side of the college an account is on: students, teachers, or the office. */
async function audienceOf(userId: string): Promise<Audience> {
  const u = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { kind: true } });
  return u.kind === "STUDENT" ? "student" : u.kind === "TEACHER" ? "teacher" : "office";
}

/** Every kind, grouped, with the college's switch: the admin page. */
export async function switches() {
  return { categories: lines(await offKinds()) };
}

/** Change the college's switch for one kind. Security kinds always go. */
export async function setSwitch(kind: string, on: boolean, actorUserId: string) {
  if (!isKind(kind)) throw new NotFoundError("Notification kind", kind);
  if (!mutable(KINDS[kind].category)) throw new ValidationError("Sign-in and security notifications always go out");
  await prisma.notificationSwitch.upsert({
    where: { kind },
    create: { kind, on, changedById: actorUserId },
    update: { on, changedById: actorUserId },
  });
  await recordAudit({ action: "notification_switch_changed", actorUserId, targetType: "notification_kind", targetId: kind, detail: { on } });
  announce(["notifications"]);
  return switches();
}

/** One person's Settings: only the categories that can reach someone like them, and which they switched off. */
export async function mine(userId: string) {
  const [audience, off, muted] = await Promise.all([
    audienceOf(userId),
    offKinds(),
    prisma.notificationMute.findMany({ where: { userId }, select: { category: true } }),
  ]);
  const categories = lines(off, audience);
  const shown = new Set(categories.map((c) => c.key));
  return { categories, muted: muted.map((m) => m.category).filter((c) => shown.has(c as Category)) };
}

/** Switch a category off (or back on) for this one person. */
export async function setMute(userId: string, category: string, muted: boolean) {
  if (!isCategory(category)) throw new NotFoundError("Notification category", category);
  if (!mutable(category)) throw new ValidationError("Sign-in and security notifications cannot be switched off");
  if (muted) {
    await prisma.notificationMute.upsert({
      where: { userId_category: { userId, category } },
      create: { userId, category },
      update: {},
    });
  } else {
    await prisma.notificationMute.deleteMany({ where: { userId, category } });
  }
  return mine(userId);
}
