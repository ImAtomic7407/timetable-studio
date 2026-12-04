/**
 * Which part of the person's pack answers which screen request, and how a part
 * is cut to the shape the screen reads. Plain functions: no database, no network
 * (`pack.ts` reads the parts and hands them in), so every mapping can be tested alone.
 *
 * `undefined` means "this request is not kept on the phone".
 */

export type Kind = "student" | "teacher";
/** Reads one kept part by name, or `undefined` when the phone has none. */
export type PartReader = (name: string) => unknown | undefined;

type Obj = Record<string, unknown>;
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? (v as Obj[]) : []);
const obj = (v: unknown): Obj | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : undefined);

/** The list of a doubts part: everything but the kept messages. */
function withoutMessages(part: unknown): Obj | undefined {
  const o = obj(part);
  if (!o) return undefined;
  const { messages: _kept, ...rest } = o;
  return rest;
}

function keptMessages(part: unknown, id: string): Obj[] | undefined {
  const m = obj(obj(part)?.messages);
  const list = m?.[id];
  return Array.isArray(list) ? (list as Obj[]) : undefined;
}

function studentThread(part: unknown, id: string): unknown {
  const t = arr(obj(part)?.threads).find((x) => x.id === id);
  const msgs = keptMessages(part, id);
  if (!t || !msgs) return undefined;
  return {
    id: t.id, ref: t.ref, teacherName: t.teacherName, subjects: t.subjects, canWrite: t.canWrite, paused: t.paused,
    messages: msgs.map((m) => ({ id: m.id, mine: m.fromStudent === true, text: m.text, at: m.at })),
  };
}

function teacherThread(part: unknown, id: string): unknown {
  const o = obj(part);
  const all = [...arr(o?.new), ...arr(o?.classes).flatMap((c) => arr(c.threads))];
  const t = all.find((x) => x.id === id);
  const msgs = keptMessages(part, id);
  if (!t || !msgs) return undefined;
  return {
    id: t.id,
    student: { name: t.studentName, rollNo: t.rollNo, className: t.className, hasPhoto: t.hasPhoto },
    answered: t.answered, paused: t.paused, pausedUntil: null,
    messages: msgs.map((m) => ({ id: m.id, fromStudent: m.fromStudent, text: m.text, at: m.at })),
  };
}

export function mapPath(kind: Kind, rawPath: string, read: PartReader): unknown | undefined {
  let url: URL;
  try { url = new URL(rawPath, "http://phone.local"); } catch { return undefined; }
  const path = url.pathname.replace(/\/+$/, "");
  const q = url.searchParams;
  const part = (n: string) => read(n);

  if (kind === "student") {
    if (path === "/api/student/home") return part("home");
    if (path === "/api/student/attendance") {
      const registers = obj(part("attendance"))?.registers;
      if (!Array.isArray(registers)) return undefined;
      // Only the first page is kept: asking for an older page ends the list.
      if (q.get("before")) return { rows: [] };
      const subject = q.get("subject");
      const rows = subject ? arr(registers).filter((r) => r.subjectName === subject) : registers;
      const limit = Number(q.get("limit"));
      return { rows: Number.isInteger(limit) && limit > 0 ? rows.slice(0, limit) : rows };
    }
    if (path === "/api/student/doubts") return withoutMessages(part("doubts"));
    const dm = /^\/api\/student\/doubts\/([^/]+)$/.exec(path);
    if (dm) return studentThread(part("doubts"), decodeURIComponent(dm[1]));
    if (path === "/api/student/requests") return part("requests");
    if (path === "/api/student/card") return part("card");
    return undefined;
  }

  if (path === "/api/class-attendance/mine") {
    const today = obj(part("today"));
    if (!today || !Array.isArray(today.meetings)) return undefined;
    const days = Number(q.get("days"));
    if (!Number.isInteger(days) || days < 1) return today;
    const t = String(today.today ?? "");
    const last = new Date(`${t}T00:00:00.000Z`);
    last.setUTCDate(last.getUTCDate() - days + 1);
    const from = last.toISOString().slice(0, 10);
    return { ...today, meetings: arr(today.meetings).filter((m) => String(m.date) >= from) };
  }
  if (path === "/api/class-attendance/sheets") {
    const r = obj(part("registers"));
    if (!r) return undefined;
    const stream = q.get("stream");
    const classId = q.get("classId");
    const before = q.get("before");
    // Only the last 14 days are kept: an older page is empty.
    if (before) return { items: [], classes: r.classes };
    return { ...r, items: arr(r.items).filter((i) => (!stream || i.streamCode === stream) && (!classId || i.classId === classId)) };
  }
  if (path === "/api/messages/mine") return part("messages");
  if (path === "/api/messages/mine/covers") {
    const covers = part("covers");
    if (!Array.isArray(covers)) return undefined;
    const dates = q.get("dates");
    const date = q.get("date");
    if (dates) { const set = new Set(dates.split(",")); return arr(covers).filter((c) => set.has(String(c.date))); }
    if (date) return arr(covers).filter((c) => c.date === date);
    return covers;
  }
  if (path === "/api/doubts") return withoutMessages(part("doubts"));
  const tm = /^\/api\/doubts\/([^/]+)$/.exec(path);
  if (tm) return teacherThread(part("doubts"), decodeURIComponent(tm[1]));
  if (path === "/api/class-board/classes") return obj(part("board"))?.classes;
  if (path === "/api/class-board/mine") return obj(part("board"))?.mine;
  if (path === "/api/materials/classes") return obj(part("material"))?.classes;
  if (path === "/api/materials/mine") return obj(part("material"))?.mine;
  if (path === "/api/leave/mine") return part("leave");
  return undefined;
}

/** The live topics that can change something kept in a pack: any of them makes the phone look at the pack's index. */
export const LIVE_TOPICS = [
  "doubts", "field-requests", "class-attendance", "cover", "timetables", "messages", "materials", "class-board", "notifications", "leave",
] as const;
