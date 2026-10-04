import type { Message, MyCover } from "./teacherApi";

/**
 * How the conversation with the office is laid out, kept apart from React so
 * it can be checked by a quick test: the teacher's own lines on the right,
 * the office's on the left, and each cover's buttons under the office's note
 * that gave it.
 */

export type Side = "me" | "them";
export type CoverAction = "accept" | "decline" | "reply" | "week";
export type Row =
  | { type: "day"; key: string; label: string }
  | { type: "msg"; key: string; m: Message; side: Side; cover?: MyCover }
  /** A cover whose note is not in the conversation (given before notes were written). */
  | { type: "cover"; key: string; cover: MyCover };

export const ACTION_LABEL: Record<CoverAction, string> = {
  accept: "I’ll take it",
  decline: "Can’t take it",
  reply: "Reply",
  week: "See in My week",
};

/** One tap sends one of these; "Write my own" is always there too. */
export const DECLINE_REASONS = [
  "I have my own class then",
  "I’m on exam duty then",
  "I’m on leave that day",
  "I have a meeting or other duty then",
];

export const sideOf = (m: Message): Side => (m.from === "teacher" ? "me" : "them");

export function dayLabel(iso: string, now = new Date()) {
  const d = new Date(iso);
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
}

/** For each cover, the office's first note about it — the one that gave it. */
export function coverAnchors(thread: Message[]) {
  const at = new Map<string, string>();
  for (const m of thread) if (m.coverId && m.kind === "notice" && m.from === "office" && !at.has(m.coverId)) at.set(m.coverId, m.id);
  return at;
}

export function chatRows(thread: Message[], covers: MyCover[], now = new Date()): Row[] {
  const byId = new Map(covers.map((c) => [c.id, c]));
  const anchors = coverAnchors(thread);
  const rows: Row[] = [];
  let lastDay = "";
  for (const m of thread) {
    const k = new Date(m.createdAt).toDateString();
    if (k !== lastDay) { rows.push({ type: "day", key: `d-${k}`, label: dayLabel(m.createdAt, now) }); lastDay = k; }
    const cover = m.coverId && anchors.get(m.coverId) === m.id ? byId.get(m.coverId) : undefined;
    rows.push({ type: "msg", key: m.id, m, side: sideOf(m), ...(cover ? { cover } : {}) });
  }
  const loose = covers.filter((c) => !anchors.has(c.id));
  if (loose.length) {
    if (lastDay !== now.toDateString()) rows.push({ type: "day", key: "d-today", label: "Today" });
    for (const c of loose) rows.push({ type: "cover", key: `cv-${c.id}`, cover: c });
  }
  return rows;
}

/** Where a cover stands, in one line, and what the teacher can do about it. */
export function coverState(c: MyCover): { status: string; actions: CoverAction[] } {
  if (c.declined && !c.declined.answer && c.started) return { status: "You asked to be let off, but the class has begun.", actions: ["week"] };
  // Taking it after all withdraws the request, so a wrong tap is easy to undo.
  if (c.declined && !c.declined.answer) return { status: "You asked to be let off. It stays yours until the office answers.", actions: ["accept", "reply", "week"] };
  if (c.started) return { status: "This class has begun.", actions: ["week"] };
  if (c.declined?.answer === "keep") return { status: "The office asked you to keep it. It stays on your day.", actions: ["reply", "week"] };
  if (c.accepted) return { status: "You said you’ll take it.", actions: ["reply", "decline", "week"] };
  return { status: "Yours unless you say you can’t take it.", actions: ["accept", "reply", "decline", "week"] };
}

/** Marking read is a write, and every write makes the chat reload. Only mark when something is unread, or it loops. */
export const needsRead = (thread: Message[]) => thread.some((m) => m.from === "office" && !m.read);

/**
 * Where the chat should sit after it changes. `placed` is what it last moved for, so a reload
 * that brings nothing new leaves the teacher where they scrolled.
 */
export function scrollPlan(placed: string | null, s: { target: string | null; lastId?: string; lastMine: boolean; nearBottom: boolean; found: boolean }):
  { to: "cover" | "bottom" | "stay"; placed: string | null } {
  if (s.target) return placed === `cover:${s.target}` || !s.found ? { to: "stay", placed } : { to: "cover", placed: `cover:${s.target}` };
  if (!s.lastId) return { to: "stay", placed };
  const key = `last:${s.lastId}`;
  if (placed === key) return { to: "stay", placed };
  // Just back from showing a cover: stay by it until something new arrives.
  if (placed?.startsWith("cover:")) return { to: "stay", placed: key };
  return placed === null || s.lastMine || s.nearBottom ? { to: "bottom", placed: key } : { to: "stay", placed: key };
}
