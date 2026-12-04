import { prisma } from "../db/client.js";
import { log } from "../log/logger.js";
import { notify, type NewNotification } from "./notifications.js";

/**
 * Notifications that follow a post (homework, a notice, material, a present
 * mark, a doubt). The post is saved first and answered at once; telling people
 * runs beside it and never fails the post: a problem is logged and dropped.
 * A notice to the whole college can reach thousands, so rows go in chunks.
 *
 * The lines are short and say what it is about (a subject, a heading), never
 * the words of a notice, homework details, a doubt or anyone's contacts.
 */

export const NOTIFY_CHUNK = 1000;

const pending = new Set<Promise<void>>();

type Lazy<T> = T | (() => Promise<T>);
const settle = <T,>(x: Lazy<T>): Promise<T> => (typeof x === "function" ? (x as () => Promise<T>)() : Promise.resolve(x));

/**
 * `who` and the line may each be worked out later (after the post), so the post's
 * answer never waits for them. Several lines are sent one after the other, in order.
 */
export function notifyLater(who: Lazy<string[]>, line: Lazy<NewNotification | NewNotification[]>): void {
  let kind = typeof line === "function" ? "notification" : [line].flat()[0]?.kind ?? "notification";
  const run = (async () => {
    const lines = [await settle(line)].flat();
    const ids = [...new Set(await settle(who))];
    for (const n of lines) {
      kind = n.kind;
      for (let i = 0; i < ids.length; i += NOTIFY_CHUNK) await notify(ids.slice(i, i + NOTIFY_CHUNK), n);
    }
  })().catch((err) => {
    log.error("notify.failed", `Could not send "${kind}" notifications`, err, { kind });
  });
  const p = run.finally(() => pending.delete(p));
  pending.add(p);
}

/** Waits for every notification still being sent (tests, and a calm shutdown). */
export async function notificationsSent(): Promise<void> {
  while (pending.size) await Promise.all([...pending]);
}

/** Sign-ins of current students in these classes (Section ids) or streams, or these students, or every current student. */
export async function studentUsers(to: { everyone?: boolean; sectionIds?: string[]; streamIds?: string[]; studentIds?: string[] }): Promise<string[]> {
  const where = to.everyone ? {} : {
    OR: [
      ...(to.sectionIds?.length ? [{ sectionId: { in: to.sectionIds } }] : []),
      ...(to.streamIds?.length ? [{ section: { streamId: { in: to.streamIds } } }] : []),
      ...(to.studentIds?.length ? [{ id: { in: to.studentIds } }] : []),
    ],
  };
  if (!to.everyone && !where.OR?.length) return [];
  const rows = await prisma.studentAccount.findMany({
    where: { student: { status: "ACTIVE", ...where } },
    select: { userId: true },
  });
  return rows.map((r) => r.userId);
}

/** A heading cut to `max` characters, with "…" when it was longer. */
export function cut(text: string, max = 80): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Mon 21 Sep" for a college day "YYYY-MM-DD" (by hand: locales differ on "Sep"/"Sept"). */
export function shortDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
