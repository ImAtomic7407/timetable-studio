import request from "supertest";
import type { Express } from "express";
import { prisma } from "../src/db/client.js";
import { DEFAULT_ROLES } from "../src/auth/permissions.js";

export { prisma };

const DEFAULT_ROLE_KEYS = DEFAULT_ROLES.map((r) => r.key);

/**
 * Reset to the seeded baseline between tests, FK-safe (child-first). The
 * codebase-owned rows survive: the ConstraintRule catalog, the PeriodSlot grid,
 * the Permission catalog, the three default roles (with their permissions reset
 * to seed defaults), and the bootstrap `dev` account. Everything a test could
 * have created — domain rows, extra users, custom roles, sessions, audit — is
 * cleared, so each test starts from the same known state.
 */
export async function resetDomain() {
  // Auth state first: sessions and audit reference users; users can reference
  // teachers (FK), so they must go before the teacher wipe below.
  await prisma.session.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.user.deleteMany({ where: { username: { not: "dev" } } });
  await prisma.role.deleteMany({ where: { key: { notIn: DEFAULT_ROLE_KEYS } } });
  // Re-assert the default roles' permission sets so a role-permissions test
  // can't bleed into the next test.
  for (const r of DEFAULT_ROLES) {
    const role = await prisma.role.findUnique({ where: { key: r.key } });
    if (!role) continue;
    await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
    if (r.permissions.length) {
      await prisma.rolePermission.createMany({
        data: r.permissions.map((permissionKey) => ({ roleId: role.id, permissionKey })),
      });
    }
  }

  // Domain rows.
  await prisma.message.deleteMany();
  await prisma.coverAssignment.deleteMany();
  await prisma.coverSettings.deleteMany();
  await prisma.notification.deleteMany();
  await prisma.leaveRequest.deleteMany();
  await prisma.attendanceMark.deleteMany();
  await prisma.attendanceDay.deleteMany();
  await prisma.attendanceSettings.deleteMany();
  await prisma.generationRun.deleteMany();
  await prisma.timetable.deleteMany();
  await prisma.scheduleSlot.deleteMany();
  await prisma.timetableRun.deleteMany();
  await prisma.sectionLabAssignment.deleteMany();
  await prisma.sectionSubjectOffering.deleteMany();
  await prisma.teacherSubjectSpecialization.deleteMany();
  await prisma.teacherAvailability.deleteMany();
  await prisma.teacherStreamAssignment.deleteMany();
  await prisma.constraintConfig.deleteMany();
  await prisma.subject.deleteMany();
  await prisma.section.deleteMany();
  await prisma.teacher.deleteMany();
  await prisma.room.deleteMany();
  await prisma.stream.deleteMany();
}

/** Log in over HTTP and return the bearer token. Defaults to the seeded dev. */
export async function loginToken(app: Express, username = "dev", password = "dev123"): Promise<string> {
  const res = await request(app).post("/api/auth/login").send({ username, password });
  if (res.status !== 200) throw new Error(`login failed for ${username}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.token as string;
}

/**
 * A supertest-like helper bound to a bearer token: `(await authed(app)).get(url)`
 * etc. return requests already carrying the Authorization header. Defaults to
 * the seeded dev account (full permissions).
 */
export async function authed(app: Express, username = "dev", password = "dev123") {
  const token = await loginToken(app, username, password);
  const auth = (r: request.Test) => r.set("Authorization", `Bearer ${token}`);
  return {
    token,
    get: (url: string) => auth(request(app).get(url)),
    post: (url: string) => auth(request(app).post(url)),
    patch: (url: string) => auth(request(app).patch(url)),
    put: (url: string) => auth(request(app).put(url)),
    delete: (url: string) => auth(request(app).delete(url)),
  };
}
