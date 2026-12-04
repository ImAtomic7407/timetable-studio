import type { Teacher } from "../../domain/types";

/** A row of the college's teacher list, as `GET /api/teachers` sends it. */
export type ListTeacher = { id: string; name: string; employeeCode: string; status?: "CURRENT" | "LEFT"; keys?: { key: string }[] };

/**
 * Who can take over a stand-in's classes: teachers still at the college, by
 * name, leaving out anyone this timetable already names (they would end up
 * twice).
 */
export function pickable(list: ListTeacher[], timetable: Teacher[], standInId: string): ListTeacher[] {
  const named = new Set(timetable.filter((t) => !t.pool && t.id !== standInId).map((t) => t.id));
  return list
    .filter((t) => t.status !== "LEFT")
    .filter((t) => !named.has(t.id) && !(t.keys ?? []).some((k) => named.has(k.key)))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** A stand-in's caps are "no limit" (99 a day, 999 a week); a real teacher gets the usual ones. */
export function asRealTeacher(t: Teacher): Teacher {
  return {
    ...t,
    pool: false,
    maxPerDay: t.maxPerDay > 5 && t.maxPerWeek > 30 ? 4 : t.maxPerDay,
    maxPerWeek: t.maxPerWeek > 30 ? 24 : t.maxPerWeek,
  };
}

/** The stand-in after the pick: that person's name and a real teacher's caps. */
export function takenBy(standIn: Teacher, person: ListTeacher): Teacher {
  return { ...asRealTeacher(standIn), name: person.name };
}
