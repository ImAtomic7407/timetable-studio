import { teacherCodeFor, type TimetableConfig } from "@core";
import { prisma } from "../db/client.js";
import { hashPassword, defaultPasswordFor } from "../auth/password.js";

/**
 * Every teacher in any timetable gets a teacher row and a login, so they show on
 * Users and can be given a QR card. The CS import only covers the teachers it
 * ships with; a teacher added or renamed later in a timetable's setup (say the
 * "English Dept" stand-in renamed to the person who actually takes the class)
 * would otherwise have no account at all.
 *
 * Runs after every setup save and at start. Safe to re-run: it only adds what is
 * missing and carries a new name over. A login someone has signed in with keeps
 * its username; nothing is switched back on or removed.
 */
export async function syncTeacherAccounts(): Promise<string[]> {
  const role = await prisma.role.findUnique({ where: { key: "teacher" } });
  if (!role) return [];

  // The same teacher can sit in several timetables under different names; the
  // timetable edited last says what they are called now.
  const timetables = await prisma.timetable.findMany({ select: { config: true }, orderBy: { updatedAt: "asc" } });
  const latest = new Map<string, { name: string; maxPerWeek?: number; maxPerDay?: number }>();
  for (const t of timetables) {
    for (const teacher of (t.config as unknown as TimetableConfig | null)?.teachers ?? []) {
      if (teacher?.id && teacher.name?.trim()) latest.set(teacher.id, { ...teacher, name: teacher.name.trim() });
    }
  }

  const taken = new Set((await prisma.user.findMany({ select: { username: true } })).map((u) => u.username));
  const created: string[] = [];

  for (const [id, t] of latest) {
    const employeeCode = teacherCodeFor(id);
    let row = await prisma.teacher.findUnique({ where: { employeeCode }, include: { userAccount: true } });
    if (!row) {
      row = await prisma.teacher.create({
        data: {
          employeeCode,
          name: t.name,
          designation: "FACULTY",
          employmentType: "FULL_TIME",
          maxPeriodsPerWeek: t.maxPerWeek || 24,
          maxClassesPerDay: t.maxPerDay || 4,
        },
        include: { userAccount: true },
      });
    } else if (row.name !== t.name) {
      await prisma.teacher.update({ where: { id: row.id }, data: { name: t.name } });
      const account = row.userAccount;
      if (account && account.name === row.name) {
        // Nobody has signed in with it yet, so the login can follow the new name
        // too: "englishdept" becomes "saanvi" once the stand-in is named.
        const unused = !account.lastLoginAt && account.username.replace(/\d+$/, "") === usernameBase(row.name);
        const data: { name: string; username?: string; passwordHash?: string } = { name: t.name };
        if (unused && usernameBase(t.name) !== usernameBase(row.name)) {
          taken.delete(account.username);
          data.username = freeUsername(t.name, taken);
          data.passwordHash = await hashPassword(defaultPasswordFor(data.username));
          taken.add(data.username);
        }
        await prisma.user.update({ where: { id: account.id }, data });
      }
    }

    if (!row.userAccount) {
      const username = freeUsername(t.name, taken);
      await prisma.user.create({
        data: {
          username,
          name: t.name,
          roleId: role.id,
          teacherId: row.id,
          passwordHash: await hashPassword(defaultPasswordFor(username)),
        },
      });
      taken.add(username);
      created.push(username);
    }
  }
  return created;
}

/** "Ms. Saanvi" → saanvi; "MDC Dept" → mdcdept; a clash gets 2, 3, … on the end. */
function freeUsername(name: string, taken: Set<string>): string {
  const base = usernameBase(name);
  let username = base;
  for (let n = 2; taken.has(username); n++) username = `${base}${n}`;
  return username;
}

function usernameBase(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(dr|mr|mrs|ms|fr|sr|prof)\b\.?/g, "")
    .replace(/[^a-z0-9]+/g, "") || "teacher";
}
