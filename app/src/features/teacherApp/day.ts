import { useEffect, useState } from "react";
import { cellKey, slotExists, teacherCodeFor, DAYS, type Day, type Period } from "../../domain/types";
import type { useStore } from "../../store/store";
import type { MyCover } from "./teacherApi";
import type { Meeting } from "./classAttendance";

type S = ReturnType<typeof useStore>;

export const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
export const fmt = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
export const clockOf = (iso: string) => fmt(new Date(iso).getHours() * 60 + new Date(iso).getMinutes());

/** "Ms. Sara" → "S": the letter people would write on a pigeonhole. */
export const initialOf = (name: string) =>
  (name.replace(/^(mr|ms|mrs|dr|prof)\.?\s+/i, "").trim()[0] ?? "?").toUpperCase();

/** Today's weekday as the timetable names it, or null on a Sunday. */
export function todayName(d = new Date()): Day | null {
  const i = d.getDay();
  return i === 0 ? null : DAYS[i - 1];
}

export const isoDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** The date of each teaching day this week (next week's on a Sunday). */
export function weekDates(d = new Date()): Map<Day, string> {
  const monday = new Date(d);
  monday.setDate(d.getDate() + (d.getDay() === 0 ? 1 : 1 - d.getDay()));
  return new Map(DAYS.map((day, i) => {
    const x = new Date(monday); x.setDate(monday.getDate() + i);
    return [day, isoDate(x)];
  }));
}

/** This week's teaching days and the next two weeks from today, for looking up cover. */
export function coverDates(week: Map<Day, string>, d = new Date()): string[] {
  const out = new Set(week.values());
  for (let i = 0; i < 14 && out.size < 14; i++) {
    const x = new Date(d); x.setDate(d.getDate() + i);
    if (x.getDay() !== 0) out.add(isoDate(x));
  }
  return [...out];
}

/**
 * Minutes since midnight, ticking. `?at=10:12` in the address pins the clock,
 * which is how the office shows a teacher's day during a demo.
 */
export function useNow() {
  const pinned = (() => {
    const at = new URLSearchParams(location.search).get("at");
    return at && /^\d{1,2}:\d{2}$/.test(at) ? toMin(at) : null;
  })();
  const read = () => pinned ?? new Date().getHours() * 60 + new Date().getMinutes();
  const [now, setNow] = useState(read);
  useEffect(() => {
    if (pinned !== null) return;
    const t = setInterval(() => setNow(read()), 15_000);
    return () => clearInterval(t);
  });
  return now;
}

export type Lesson = { sectionId: string; sectionName: string; subjectName: string; subjectCode?: string; roomName: string | null; teacherName?: string };

/** Everything the teacher screens need from the published timetable. */
export function teacherWeek(s: S) {
  const { snap, maps, activeTimetable, effectiveUser } = s;
  if (!snap || !activeTimetable) return null;
  const code = effectiveUser?.teacherCode;
  const teacher = snap.teachers.find((t) =>
    t.id === effectiveUser?.teacherId || (!!code && teacherCodeFor(t.id) === code)) ?? null;
  const grid = activeTimetable.config.grid;

  const describe = (sectionId: string, day: Day, n: number): Lesson | null => {
    const c = activeTimetable.cells[cellKey(sectionId, day, n as Period)];
    if (!c?.subjectId) return null;
    return {
      sectionId,
      sectionName: maps.sections.get(sectionId)?.name ?? sectionId,
      subjectName: maps.subjects.get(c.subjectId)?.name ?? "",
      subjectCode: maps.subjects.get(c.subjectId)?.code,
      roomName: c.roomId ? maps.rooms.get(c.roomId)?.name ?? null : null,
      teacherName: c.teacherId ? maps.teachers.get(c.teacherId)?.name : undefined,
    };
  };
  /** The class this teacher has in a slot, if any. */
  const mine = (day: Day, n: number): Lesson | null => {
    if (!teacher) return null;
    for (const sec of snap.sections) {
      if (!slotExists(grid, sec.year, day, n)) continue;
      const c = activeTimetable.cells[cellKey(sec.id, day, n as Period)];
      if (c?.subjectId && c.teacherId === teacher.id) return describe(sec.id, day, n);
    }
    return null;
  };
  /** A period no class has (Saturday's sixth) is not part of anyone's day. */
  const exists = (day: Day, n: number) => snap.sections.some((sec) => slotExists(grid, sec.year, day, n));
  const forSection = (sectionId: string, day: Day, n: number) => {
    const sec = maps.sections.get(sectionId);
    return sec && slotExists(grid, sec.year, day, n) ? describe(sectionId, day, n) : null;
  };
  /** The sections this teacher teaches, for marking "yours" in the class list. */
  const mySections = new Set<string>();
  if (teacher) for (const d of grid.days) for (const p of grid.periods) {
    const l = mine(d, p.n); if (l) mySections.add(l.sectionId);
  }
  return { teacher, grid, timetable: activeTimetable, sections: snap.sections, mine, exists, forSection, mySections };
}
export type TeacherWeek = NonNullable<ReturnType<typeof teacherWeek>>;

/** One stop on the Today deck. */
export type Item = {
  kind: "class" | "free" | "lunch";
  n: number;
  s: number; e: number; start: string; end: string;
  lesson: Lesson | null;
  cover: MyCover | null;
};

export function dayItems(w: TeacherWeek, day: Day, covers: MyCover[]): Item[] {
  const out: Item[] = [];
  const periods = w.grid.periods.filter((p) => w.exists(day, p.n));
  periods.forEach((p, i) => {
    const prev = periods[i - 1];
    if (prev && prev.n === w.grid.lunchAfter) {
      out.push({ kind: "lunch", n: 0, s: toMin(prev.end), e: toMin(p.start), start: prev.end, end: p.start, lesson: null, cover: null });
    }
    const cover = covers.find((c) => c.period === p.n) ?? null;
    const lesson = cover
      ? { sectionId: cover.sectionId, sectionName: cover.sectionName, subjectName: cover.subjectName, roomName: cover.roomName }
      : w.mine(day, p.n);
    out.push({ kind: lesson ? "class" : "free", n: p.n, s: toMin(p.start), e: toMin(p.end), start: p.start, end: p.end, lesson, cover });
  });
  return out;
}

export const statusOf = (it: Item, now: number) => (now >= it.e ? "past" : now >= it.s ? "now" : "later");
export function currentIndex(list: Item[], now: number) {
  const run = list.findIndex((it) => now >= it.s && now < it.e);
  if (run >= 0) return run;
  const nx = list.findIndex((it) => now < it.s);
  return nx >= 0 ? nx : Math.max(0, list.length - 1);
}
export function stateLine(list: Item[], now: number) {
  const t = list.filter((it) => it.kind === "class"), first = t[0], last = t[t.length - 1];
  const run = list.find((it) => now >= it.s && now < it.e);
  const nx = t.find((it) => it.s > now);
  if (run && run.kind === "class") return { live: true, text: `In class · ${run.e - now} min left` };
  if (!first) return { live: false, text: "No classes today" };
  if (now >= last.e) return { live: false, text: "Done for today" };
  if (now < first.s) return { live: false, text: `First class at ${first.start}` };
  if (run && run.kind === "lunch") return { live: false, text: `Lunch · next class at ${nx?.start}` };
  return { live: false, text: `Free now · next class at ${nx?.start}` };
}
/** What became of a class, from the college's registers: never from the clock. */
export type Outcome = "taught" | { takenBy: string } | "not_taken";

/** Null when there is no record to go by (no answer from the college): the card then only says it ended. */
export function outcomeOf(m: Meeting | null | undefined): Outcome | null {
  if (!m) return null;
  if (m.sheet) return "taught";
  if (m.takenBy) return { takenBy: m.takenBy };
  return "not_taken";
}

/** The teacher who is taking (or took) this class instead, or null when it is the teacher's own to mark. */
export function othersClass(m: Meeting): string | null {
  return m.takenBy || m.coveredBy || null;
}

/** The line under a class another teacher is taking; a finished one taken by them already says so in its word. */
export function coverNote(m: Meeting, past: boolean): string | null {
  if (m.takenBy) return past ? null : `Taken by ${m.takenBy}`;
  return m.coveredBy ? `Covered by ${m.coveredBy}` : null;
}

/**
 * The word on a card. A finished class says "Taught" only when the teacher's own register was
 * taken, "Taken by …" when another teacher's was, and "Not taken" when the college has none.
 */
export function labelFor(it: Item, now: number, outcome: Outcome | null = null) {
  const st = statusOf(it, now);
  if (st === "now") return it.kind === "class" ? `Now · ${it.e - now} min left` : it.kind === "lunch" ? "Lunch now" : `Free now · till ${it.end}`;
  if (st === "past") {
    if (it.kind !== "class") return "Done";
    if (!outcome) return "Ended";
    return outcome === "taught" ? "Taught" : outcome === "not_taken" ? "Not taken" : `Taken by ${outcome.takenBy}`;
  }
  const mins = it.s - now;
  return mins <= 60 ? `Starts in ${mins} min` : `Starts at ${it.start}`;
}
export const greeting = (now: number) => (now < 720 ? "Good morning" : now < 1020 ? "Good afternoon" : "Good evening");
