import { type TimetableConfig } from "@core";
import { prisma } from "../db/client.js";
import { hashPassword, oneTimePassword } from "../auth/password.js";
import { createAccount } from "./accounts.js";
import { linkKeys } from "./teacherKeys.js";

/**
 * A sign-in for every teacher the timetables name who is on the master list and
 * has none yet, so they show on Users and can be given a QR card. Used by the
 * CS import after it fills the master list. It never adds a teacher: the
 * master list is changed only on purpose (Teachers, or the import), and a
 * timetable that names someone not on it is refused when it is saved.
 * The account starts on a password nobody knows: the office hands one over
 * with "Reset password" (or a QR card) when the teacher first needs it.
 */
export async function syncTeacherAccounts(): Promise<string[]> {
  const role = await prisma.role.findUnique({ where: { key: "teacher" } });
  if (!role) return [];

  const timetables = await prisma.timetable.findMany({ select: { config: true } });
  const keys = new Set<string>();
  for (const t of timetables) {
    for (const teacher of (t.config as unknown as TimetableConfig | null)?.teachers ?? []) if (teacher?.id) keys.add(teacher.id);
  }
  const linked = await linkKeys([...keys]);
  const teachers = await prisma.teacher.findMany({
    where: { id: { in: [...new Set(linked.values())] }, account: null, status: "CURRENT" },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });

  const taken = new Set((await prisma.user.findMany({ select: { username: true } })).map((u) => u.username));
  const created: string[] = [];
  for (const t of teachers) {
    const username = freeUsername(t.name, taken);
    await createAccount(
      { username, name: t.name, roleId: role.id, passwordHash: await hashPassword(oneTimePassword()), owner: { kind: "TEACHER", teacherId: t.id } },
      { id: true },
    );
    taken.add(username);
    created.push(username);
  }
  return created;
}

/** "Ms. Sanha" → sanha; "MDC Dept" → mdcdept; a clash gets 2, 3, … on the end. */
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
