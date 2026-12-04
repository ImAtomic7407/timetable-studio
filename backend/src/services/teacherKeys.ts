import type { Prisma } from "@prisma/client";
import { teacherCodeFor } from "@core";
import { prisma } from "../db/client.js";
import { ValidationError } from "./errors.js";

/**
 * How a timetable's teacher id ("mr-rohan") becomes a row of the master list. One
 * primary-key lookup in TeacherKey; once linked, the employee code and the name
 * play no part, so either can change without breaking the link.
 *
 * A timetable id seen for the first time is linked by the old code rule
 * ("mr-rohan" → ROHAN) if a teacher has that code; after that the link is stored.
 */

type Db = Prisma.TransactionClient | typeof prisma;

/** Store links for the ids not linked yet, where the code rule finds a teacher. */
export async function linkKeys(keys: string[], db: Db = prisma): Promise<Map<string, string>> {
  const wanted = [...new Set(keys)];
  if (!wanted.length) return new Map();
  const found = new Map((await db.teacherKey.findMany({ where: { key: { in: wanted } } })).map((r) => [r.key, r.teacherId]));
  const missing = wanted.filter((k) => !found.has(k));
  if (missing.length) {
    const codes = missing.map((k) => teacherCodeFor(k));
    // A timetable may also name a teacher by their master-list id (picked from the list).
    const teachers = await db.teacher.findMany({
      where: { OR: [{ id: { in: missing } }, { employeeCode: { in: [...missing, ...codes] } }] },
      select: { id: true, employeeCode: true },
    });
    const byCode = new Map(teachers.map((t) => [t.employeeCode, t.id]));
    const byId = new Set(teachers.map((t) => t.id));
    for (const key of missing) {
      const teacherId = (byId.has(key) ? key : undefined) ?? byCode.get(key) ?? byCode.get(teacherCodeFor(key));
      if (!teacherId) continue;
      await db.teacherKey.upsert({ where: { key }, create: { key, teacherId }, update: {} });
      found.set(key, teacherId);
    }
  }
  return found;
}

/** The Teacher id a timetable id means. Refuses one that is not on the master list. */
export async function teacherIdFor(key: string, name = key, db: Db = prisma): Promise<string> {
  const teacherId = (await linkKeys([key], db)).get(key);
  if (!teacherId) {
    throw new ValidationError(`${name} is on the timetable but not on the list of teachers. Add them under Teachers first.`);
  }
  return teacherId;
}

/** Many at once: timetable id → Teacher id, for the ones on the master list. */
export function teacherIdsFor(keys: string[], db: Db = prisma): Promise<Map<string, string>> {
  return linkKeys(keys, db);
}

/** The timetable ids that name this teacher. */
export async function keysOf(teacherId: string, db: Db = prisma): Promise<string[]> {
  const rows = await db.teacherKey.findMany({ where: { teacherId }, select: { key: true } });
  return rows.map((r) => r.key);
}

type TimetableTeacher = { id: string; name: string; pool?: boolean };

/**
 * A timetable's setup is being saved: look only at the teachers it changes.
 * One that is new to this timetable must be on the master list (a stand-in for
 * another department is not a person, so it is let through). One whose name
 * was changed here carries the new name to their master-list row — nothing
 * else is read or written, however many timetables or teachers there are.
 */
export async function checkTimetableTeachers(next: TimetableTeacher[], before: TimetableTeacher[], db: Db = prisma) {
  const was = new Map(before.map((t) => [t.id, t]));
  // A stand-in turned into a real person counts as new: that person must be on the list too.
  const added = next.filter((t) => !t.pool && (!was.has(t.id) || was.get(t.id)!.pool));
  const renamed = next.filter((t) => !t.pool && was.has(t.id) && !was.get(t.id)!.pool && t.name.trim() && t.name.trim() !== was.get(t.id)!.name.trim());
  if (!added.length && !renamed.length) return;

  const linked = await linkKeys([...added, ...renamed].map((t) => t.id), db);
  const unknown = added.filter((t) => !linked.has(t.id));
  if (unknown.length) {
    const names = unknown.map((t) => t.name || t.id).join(", ");
    throw new ValidationError(`${names} ${unknown.length === 1 ? "is" : "are"} not on the list of teachers. Pick ${unknown.length === 1 ? "them" : "each"} from the list, or add them to it first.`);
  }
  for (const t of renamed) {
    const teacherId = linked.get(t.id);
    if (!teacherId) continue;
    const row = await db.teacher.update({
      where: { id: teacherId }, data: { name: t.name.trim() },
      select: { account: { select: { user: { select: { id: true, name: true } } } } },
    });
    // Their sign-in shows the same name, unless someone gave it another one; the username never moves.
    const user = row.account?.user;
    if (user && user.name.trim() === was.get(t.id)!.name.trim()) await db.user.update({ where: { id: user.id }, data: { name: t.name.trim() } });
  }
}

/** Point a timetable id at a teacher on the master list (a stand-in now taken by a real person). */
export async function linkKey(key: string, teacherId: string, db: Db = prisma) {
  const teacher = await db.teacher.findUnique({ where: { id: teacherId }, select: { id: true } });
  if (!teacher) throw new ValidationError("That teacher is not on the list of teachers.");
  await db.teacherKey.upsert({ where: { key }, create: { key, teacherId }, update: { teacherId } });
}
