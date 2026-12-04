import { dayOf } from "../../domain/dayOf";
import type { Homework, Notice, Period, StudentHome, TodayClass } from "./studentApi";

/** The rules of the student's screens, kept out of the components so they can be checked without a browser. */

export const NEED = 0.75;
export const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

export const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};
export const pad = (n: number) => String(n).padStart(2, "0");
export const clock = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromIso = (iso: string) => new Date(`${iso}T12:00:00`);
export const addDays = (iso: string, n: number) => {
  const d = fromIso(iso);
  d.setDate(d.getDate() + n);
  return isoDay(d);
};

export const greeting = (hhmm: string) => (toMin(hhmm) < 12 * 60 ? "Good morning" : toMin(hhmm) < 17 * 60 ? "Good afternoon" : "Good evening");
export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;
export const initials = (name: string) => {
  const w = name.trim().split(/\s+/).filter(Boolean);
  return ((w[0]?.[0] ?? "") + (w.length > 1 ? w[w.length - 1][0] : "")).toUpperCase();
};
export const longDate = (iso: string) => fromIso(iso).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
export const shortDate = (iso: string) => fromIso(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
export const dayOfIso = (iso: string) => fromIso(iso).toLocaleDateString("en-GB", { weekday: "long" });
const ORD = ["th", "st", "nd", "rd"];
export const ordinal = (n: number) => `${n}${(n % 100 >= 11 && n % 100 <= 13) ? "th" : ORD[n % 10] ?? "th"}`;

/** Back-to-back periods of the same class (a double lab, say) shown as one. */
export type Block<P extends Period = Period> = Period & { first: number; last: number; periods: P[] };
export function blocks<P extends Period>(periods: P[], lunchAfter = 0): Block<P>[] {
  const out: Block<P>[] = [];
  for (const p of [...periods].sort((a, b) => a.period - b.period)) {
    const prev = out[out.length - 1];
    const joins = prev && prev.last + 1 === p.period && prev.last !== lunchAfter
      && prev.subjectName === p.subjectName && prev.teacherName === p.teacherName && prev.roomName === p.roomName
      && (prev.periods[0] as Partial<TodayClass>).cover === (p as Partial<TodayClass>).cover;
    if (joins) {
      prev.last = p.period;
      prev.end = p.end;
      prev.periods.push(p);
    } else {
      out.push({ ...p, first: p.period, last: p.period, periods: [p] });
    }
  }
  return out;
}
export const periodWords = (b: { first: number; last: number }) =>
  b.first === b.last ? `${ordinal(b.first)} period` : `${ordinal(b.first)}–${ordinal(b.last)} period`;

/** Where the day stands: the class on now, the one after, and the rest of today. */
export type DayPlan = {
  state: "none" | "before" | "during" | "between" | "after";
  current: Block<TodayClass> | null;
  /** Minutes left in the current class, and how far through it is (0–1). */
  minutesLeft: number;
  progress: number;
  next: Block<TodayClass> | null;
  later: Block<TodayClass>[];
  doneAt: string | null;
};
export function dayPlan(today: TodayClass[], now: string, lunchAfter = 0): DayPlan {
  const all = blocks(today, lunchAfter);
  const t = toMin(now);
  const doneAt = all.length ? all[all.length - 1].end : null;
  const base = { current: null, minutesLeft: 0, progress: 0, next: null, later: [] as Block<TodayClass>[], doneAt };
  if (!all.length) return { state: "none", ...base };
  const current = all.find((b) => toMin(b.start) <= t && t < toMin(b.end)) ?? null;
  const ahead = all.filter((b) => toMin(b.start) > t);
  if (current) {
    const len = toMin(current.end) - toMin(current.start);
    return {
      state: "during", current, minutesLeft: toMin(current.end) - t, progress: len ? (t - toMin(current.start)) / len : 0,
      next: ahead[0] ?? null, later: ahead, doneAt,
    };
  }
  if (!ahead.length) return { state: "after", ...base };
  return { state: ahead.length === all.length ? "before" : "between", ...base, next: ahead[0], later: ahead };
}

/** A time as the student reads it: "09:04", whatever shape it came in ("9:04", "09:04:00", a full date and time). */
export function shownTime(t: string | null | undefined): string {
  const m = t ? /(\d{1,2}):(\d{2})/.exec(t) : null;
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : "";
}

/** One row of the register list: present (with the time), being taken while the class is still on, or absent. */
export function registerMark(r: { present: boolean; open?: boolean; markedAt: string | null }): { tone: "in" | "open" | "out"; text: string } {
  if (r.present) return { tone: "in", text: shownTime(r.markedAt) ? `Present · ${shownTime(r.markedAt)}` : "Present" };
  return r.open ? { tone: "open", text: "Being taken" } : { tone: "out", text: "Absent" };
}

/** The student's mark for the period on now within a block, else the last one written. */
export function blockMark(b: Block<TodayClass>, now: string): { mark: TodayClass["mark"]; at: string | null } {
  const t = toMin(now);
  const on = b.periods.find((p) => toMin(p.start) <= t && t < toMin(p.end)) ?? b.periods[b.periods.length - 1];
  const marked = on.mark === "present" || on.mark === "absent" ? on : [...b.periods].reverse().find((p) => p.mark === "present");
  return { mark: marked?.mark ?? on.mark, at: shownTime(marked?.markedAt) || null };
}

export const lunch = (grid: StudentHome["grid"]) => {
  const before = grid.periods.find((p) => p.n === grid.lunchAfter);
  const after = grid.periods.find((p) => p.n === grid.lunchAfter + 1);
  return before && after && toMin(after.start) > toMin(before.end) ? { after: grid.lunchAfter, start: before.end, end: after.start } : null;
};

/** Attendance as a whole number of per cent, or null before any class has been counted. */
export const percent = (present: number, total: number) => (total ? Math.round((present / total) * 100) : null);
/**
 * What the 75% rule means today: whether one more absence would drop below 75%
 * (miss = 0), or how many in a row must be attended to get back to it. The
 * count of classes that could be missed is never shown to the student.
 */
export function standing(present: number, total: number, need = NEED): { ok: boolean; miss: number; attend: number } {
  if (!total) return { ok: true, miss: 0, attend: 0 };
  if (present / total >= need) return { ok: true, miss: Math.max(0, Math.floor(present / need - total + 1e-9)), attend: 0 };
  return { ok: false, miss: 0, attend: Math.ceil((need * total - present) / (1 - need) - 1e-9) };
}
export function standingWords(present: number, total: number): string {
  const s = standing(present, total);
  if (!total) return "No classes counted yet";
  if (!s.ok) return `Below 75% · attend the next ${s.attend} to get back above`;
  // Never how many may be missed: only a warning at the line, or the way back above it.
  return s.miss ? "Above 75%" : "Right at 75% · don't miss the next one";
}

/** Still to hand in, measured against the student's own clock (the page may stay open all day). */
export const stillOpen = (h: Pick<Homework, "dueDate" | "dueAt">, today: string, now: string) =>
  h.dueDate > today || (h.dueDate === today && toMin(now) < toMin(h.dueAt));

export function dueWords(h: Pick<Homework, "dueDate" | "dueAt">, today: string): string {
  if (h.dueDate === today) return `Due today · ${h.dueAt}`;
  if (h.dueDate === addDays(today, 1)) return `Due tomorrow · ${h.dueAt}`;
  return `Due ${shortDate(h.dueDate)}`;
}
export const dayWords = (iso: string, today: string) =>
  iso === today ? "Today" : iso === addDays(today, 1) ? "Tomorrow" : shortDate(iso);

/** Open homework under its due day, soonest first; homework that has passed moves to the short list. */
export function rollHomework(h: StudentHome["homework"], today: string, now: string) {
  const open: Homework[] = [];
  const past: Homework[] = [];
  for (const x of h.open) (stillOpen(x, today, now) ? open : past).push(x);
  for (const x of h.past) past.push(x);
  open.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.dueAt.localeCompare(b.dueAt) || a.subjectName.localeCompare(b.subjectName));
  past.sort((a, b) => b.dueDate.localeCompare(a.dueDate) || b.dueAt.localeCompare(a.dueAt));
  const groups: { date: string; items: Homework[] }[] = [];
  for (const x of open) {
    const g = groups[groups.length - 1];
    if (g?.date === x.dueDate) g.items.push(x);
    else groups.push({ date: x.dueDate, items: [x] });
  }
  return { groups, open, past };
}

/** Who a notice is from, in a few words. */
export function noticeFrom(n: Notice): string {
  if (n.byTeacher) return n.authorName;
  return n.authorName ? `${n.authorName} · Office` : "Office";
}
export function noticeTo(n: Notice): string {
  if (n.everyone) return "Everyone";
  return n.to.map((t) => t.name).join(", ");
}
export const noticeWhen = (n: Notice, today: string) => {
  const day = dayOf(n.createdAt);
  return dayWords(day, today) === "Today" ? "Today" : shortDate(day);
};

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
export const fileKind = (mime: string, name: string) => {
  if (mime === "application/pdf") return "PDF";
  if (mime.startsWith("image/")) return "Picture";
  const ext = /\.([a-z0-9]{1,5})$/i.exec(name)?.[1];
  return ext ? ext.toUpperCase() : "File";
};
export const opensInPage = (mime: string) => mime === "application/pdf" || mime.startsWith("image/");

/** The six school days of the week that holds `today` (on Sunday, the coming week). */
export function weekDates(today: string): { day: string; date: string }[] {
  const d = fromIso(today);
  const dow = d.getDay(); // 0 Sunday
  const monday = addDays(today, dow === 0 ? 1 : 1 - dow);
  return DAY_NAMES.map((day, i) => ({ day, date: addDays(monday, i) }));
}

/** The tabs of the student app, in the order they sit in the bar. */
export type STab = "now" | "home" | "week" | "attendance" | "homework" | "material" | "notices" | "doubts" | "settings";

/** How long before the first class the app already opens on Now. */
export const EARLY_MIN = 30;

/**
 * The page the app opens on, chosen once when it loads: Now from 30 minutes
 * before the first class until the last class ends, Home the rest of the time
 * (and on a day with no classes). A tap on a tab wins over this afterwards.
 */
export function openingTab(home: Pick<StudentHome, "todayClasses">, now: string): "now" | "home" {
  const all = home.todayClasses;
  if (!all.length) return "home";
  const first = Math.min(...all.map((p) => toMin(p.start)));
  const last = Math.max(...all.map((p) => toMin(p.end)));
  const t = toMin(now);
  return t >= first - EARLY_MIN && t < last ? "now" : "home";
}

/** What the Now card shows about the class on now: who, where, time left and the student's own mark. */
export type NowCard = {
  state: DayPlan["state"];
  /** Subject, with " — Lab" for a lab. */
  title: string | null;
  teacher: string | null;
  room: string | null;
  start: string | null;
  end: string | null;
  minutesLeft: number;
  progress: number;
  mark: "present" | "absent" | "open" | "none";
  markAt: string | null;
  next: { title: string; start: string; room: string | null } | null;
};
export function nowCard(home: Pick<StudentHome, "todayClasses" | "grid">, now: string): NowCard {
  const plan = dayPlan(home.todayClasses, now, home.grid.lunchAfter);
  const b = plan.current ?? plan.next;
  const lab = (x: { subjectName: string; kind: string }) => `${x.subjectName}${x.kind === "lab" ? " — Lab" : ""}`;
  const next = plan.state === "during" ? plan.next : null;
  const m = plan.current ? blockMark(plan.current, now) : null;
  return {
    state: plan.state,
    title: b ? lab(b) : null,
    teacher: b ? (b.periods[0].cover ? `${b.periods[0].cover} (for ${b.teacherName})` : b.teacherName) || null : null,
    room: b?.roomName || null,
    start: b?.start ?? null, end: b?.end ?? null,
    minutesLeft: plan.minutesLeft, progress: plan.progress,
    mark: m?.mark ?? "none", markAt: m?.at ?? null,
    next: next ? { title: lab(next), start: next.start, room: next.roomName || null } : null,
  };
}
/** The teacher whose name the Now class carries (the one it belongs to, not a cover), matched against the doubts list. */
export function teacherRefFor(name: string | null, teachers: { ref: string; name: string }[]): string | null {
  if (!name) return null;
  const want = name.replace(/\s*\(for .*$/, "").trim().toLowerCase();
  return teachers.find((t) => t.name.trim().toLowerCase() === want)?.ref ?? null;
}
