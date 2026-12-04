import { prisma } from "./helpers.js";
import { createAccount } from "../src/services/accounts.js";

/** Monday 21 September 2026, at a local clock time. */
export const mon = (h: number, m: number) => new Date(2026, 8, 21, h, m);
export const MONDAY = "2026-09-21";

const period = (n: number, start: string, end: string) => ({ n, start, end });

/**
 * A published week small enough to reason about: Sara teaches BCA 1 A in
 * periods 1 and 3 on Monday, Rohan teaches it in period 2, Meena has no class.
 * Lunch is after period 2, so period 3 is the afternoon.
 */
export async function publishSmallWeek() {
  const config = {
    streams: [{ id: "bca", name: "BCA", code: "BCA", managerUserId: null, periodsPerDay: 6, daysPerWeek: 6, note: "" }],
    sections: [{ id: "bca1a", name: "BCA 1st sem · A", program: "bca", year: 1, section: "A" }],
    teachers: [["ms-sara", "Ms. Sara"], ["mr-rohan", "Mr. Rohan"], ["ms-meena", "Ms. Meena"]].map(([id, name]) => ({
      id, name, department: "CS", email: "", maxPerDay: 5, maxPerWeek: 24,
      unavailable: [], prefersEarly: false, note: "", primarySubjectIds: [],
    })),
    rooms: [{ id: "r1", name: "Room 101", kind: "room", capacity: 60, shared: false }],
    subjects: [
      { id: "c", name: "Programming in C", code: "C", kind: "theory", programs: ["bca"], weeklyCount: 4, eligibleTeacherIds: [] },
      { id: "m", name: "Mathematics", code: "M", kind: "theory", programs: ["bca"], weeklyCount: 4, eligibleTeacherIds: [] },
    ],
    batchSubjects: [],
    rules: [],
    grid: {
      days: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
      periods: [period(1, "09:00", "09:50"), period(2, "09:55", "10:45"), period(3, "11:40", "12:30")],
      lunchAfter: 2,
      lastPeriodByYear: {},
      lastPeriodByDay: {},
    },
  };
  const cell = (subjectId: string, teacherId: string) => ({ subjectId, teacherId, roomId: "r1", locked: false, note: "" });
  const cells = {
    "bca1a|Monday|1": cell("c", "ms-sara"),
    "bca1a|Monday|2": cell("m", "mr-rohan"),
    "bca1a|Monday|3": cell("c", "ms-sara"),
    "bca1a|Tuesday|1": cell("c", "mr-rohan"),
  };
  // The master list holds every teacher the week names, linked by timetable id.
  for (const t of config.teachers) {
    const code = t.id.replace(/^(mr|ms)-/, "").toUpperCase();
    const row = await prisma.teacher.upsert({ where: { employeeCode: code }, create: { employeeCode: code, name: t.name }, update: {} });
    await prisma.teacherKey.upsert({ where: { key: t.id }, create: { key: t.id, teacherId: row.id }, update: {} });
  }
  return prisma.timetable.create({
    data: { name: "Live week", stage: "PUBLISHED", cells, config, createdByName: "test" },
  });
}

/** A signed-in-able account in `roleKey`, optionally linked to a teacher by employee code. */
export async function account(username: string, roleKey: string, employeeCode?: string) {
  const role = await prisma.role.findUniqueOrThrow({ where: { key: roleKey } });
  // A teacher account always has a teacher behind it: make one when no code is given.
  const code = employeeCode ?? (roleKey === "teacher" ? username.toUpperCase() : null);
  const teacher = code
    ? await prisma.teacher.upsert({ where: { employeeCode: code }, create: { employeeCode: code, name: username }, update: {} })
    : null;
  const user = await createAccount(
    {
      username, name: username[0].toUpperCase() + username.slice(1), passwordHash: "x", roleId: role.id,
      owner: teacher ? { kind: "TEACHER", teacherId: teacher.id } : { kind: "STAFF" },
    },
    { id: true, username: true, name: true, isActive: true, kind: true },
  );
  return { ...user, teacherId: teacher?.id ?? null };
}

type Arrival = "ON_TIME" | "LATE" | "HALF_DAY" | "ON_LEAVE";
/** The teacher's own arrival for a day (a register opens only for a teacher who is in). */
export async function markIn(key: string, name: string, arrivedAt: Date | null, status: Arrival = "ON_TIME", date = MONDAY) {
  const teacherId = (await prisma.teacherKey.findUniqueOrThrow({ where: { key } })).teacherId;
  const data = { status, arrivedAt, method: "BY_HAND" as const, teacherName: name, teacherId };
  await prisma.attendanceMark.upsert({ where: { date_teacherKey: { date, teacherKey: key } }, create: { date, teacherKey: key, ...data }, update: data });
}
/** Both teachers of the small week marked in on time on a day (Monday by default). */
export async function markInBoth(date = MONDAY) {
  const [y, m, dd] = date.split("-").map(Number);
  await markIn("ms-sara", "Ms. Sara", new Date(y, m - 1, dd, 8, 45), "ON_TIME", date);
  await markIn("mr-rohan", "Mr. Rohan", new Date(y, m - 1, dd, 8, 45), "ON_TIME", date);
}
