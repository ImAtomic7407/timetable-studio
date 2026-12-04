import { DAYS, parseCellKey, type Day, type Timetable } from "@core";
import { fromTimetable } from "./publishedTimetable.js";

/**
 * One class's week in the published timetable, period by period. Worked out once
 * per timetable version (`fromTimetable`) and shared by every request, so the
 * student's home page and the homework due times never walk all the cells again.
 */
export type ClassPeriod = {
  period: number;
  start: string;
  end: string;
  subjectId: string;
  subjectName: string;
  kind: "theory" | "lab" | "fixed";
  teacherId: string | null;
  teacherName: string;
  roomName: string | null;
};

export type ClassWeek = Map<Day, ClassPeriod[]>;

/** Every class's week, keyed by the timetable's class id. */
export function classWeeks(tt: Timetable): Map<string, ClassWeek> {
  return fromTimetable(tt, "class-weeks", (t) => {
    const { subjects, teachers, rooms, grid } = t.config;
    const subjectOf = new Map(subjects.map((s) => [s.id, s]));
    const teacherOf = new Map(teachers.map((x) => [x.id, x.name]));
    const roomOf = new Map(rooms.map((r) => [r.id, r.name]));
    const slotOf = new Map(grid.periods.map((p) => [p.n, p]));
    const out = new Map<string, ClassWeek>();
    for (const [key, cell] of Object.entries(t.cells)) {
      if (!cell?.subjectId) continue;
      const at = parseCellKey(key);
      const slot = slotOf.get(at.period);
      if (!slot) continue;
      const subject = subjectOf.get(cell.subjectId);
      const week = out.get(at.sectionId) ?? out.set(at.sectionId, new Map()).get(at.sectionId)!;
      const day = week.get(at.day) ?? week.set(at.day, []).get(at.day)!;
      day.push({
        period: at.period,
        start: slot.start,
        end: slot.end,
        subjectId: cell.subjectId,
        subjectName: subject?.name ?? cell.subjectId,
        kind: subject?.kind ?? "theory",
        teacherId: cell.teacherId,
        teacherName: (cell.teacherId && teacherOf.get(cell.teacherId)) || "",
        roomName: (cell.roomId && roomOf.get(cell.roomId)) || null,
      });
    }
    for (const week of out.values()) for (const day of week.values()) day.sort((a, b) => a.period - b.period);
    return out;
  });
}

/** The class's periods on that weekday (empty on a Sunday or a free day). */
export function periodsOn(tt: Timetable, classId: string, day: Day | null): ClassPeriod[] {
  if (!day) return [];
  return classWeeks(tt).get(classId)?.get(day) ?? [];
}

/** The day after "YYYY-MM-DD", as "YYYY-MM-DD" (calendar days, no clock). */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const at = new Date(Date.UTC(y, m - 1, d + n));
  return at.toISOString().slice(0, 10);
}

/** Monday..Saturday for a "YYYY-MM-DD", or null on a Sunday. */
export function dayOf(date: string): Day | null {
  const [y, m, d] = date.split("-").map(Number);
  const js = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return js === 0 ? null : DAYS[js - 1];
}
