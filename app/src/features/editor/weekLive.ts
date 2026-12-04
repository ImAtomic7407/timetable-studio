import type { Day } from "../../domain/types";

/** `GET /api/attendance-records/week`: counts and teachers' names only, never a student. */
export type WeekRegister = { id: string; classId: string; date: string; period: number; teacherName: string; present: number; total: number };
export type WeekCover = { classId: string; date: string; period: number; coverName: string; absentName: string };
export type WeekLive = {
  from: string; to: string; today: string;
  dates: Record<Day, string>;
  strength: Record<string, number>;
  registers: WeekRegister[];
  covers: WeekCover[];
};

/** What one grid cell knows about this week. */
export type CellWeek = { date: string; when: "past" | "today" | "later"; register?: WeekRegister; cover?: WeekCover; strength?: number };

/** One lookup per week, keyed like the grid's cells (`classId|Day|period`). */
export function indexWeek(w: WeekLive): (classId: string, day: Day, period: number) => CellWeek | undefined {
  const at = (classId: string, date: string, period: number) => `${classId}|${date}|${period}`;
  const regs = new Map(w.registers.map((r) => [at(r.classId, r.date, r.period), r]));
  const covers = new Map(w.covers.map((c) => [at(c.classId, c.date, c.period), c]));
  return (classId, day, period) => {
    const date = w.dates[day];
    if (!date) return undefined;
    const k = at(classId, date, period);
    return {
      date,
      when: date < w.today ? "past" : date === w.today ? "today" : "later",
      register: regs.get(k),
      cover: covers.get(k),
      strength: w.strength[classId],
    };
  };
}

/** The register line on the hover card, in plain words. */
export function registerLine(c: CellWeek): string {
  if (c.register) return `${c.register.present} of ${c.register.total} present`;
  if (c.when === "later") return "Not held yet";
  return c.when === "today" ? "Register not taken yet" : "No register taken";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Wed 14 Oct" from "2026-10-14" and its weekday. */
export function shortDate(iso: string, day: Day): string {
  const [, m, d] = iso.split("-").map(Number);
  return `${day.slice(0, 3)} ${d} ${MONTHS[m - 1]}`;
}
