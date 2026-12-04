import request from "supertest";
import type { Express } from "express";
import { prisma } from "../src/db/client.js";
import { notificationsSent } from "../src/services/notifyMany.js";
import { DEFAULT_ROLES } from "../src/auth/permissions.js";
import { hashPassword } from "../src/auth/password.js";

let devHash: string | undefined;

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
  // Notifications still being sent from the last test land first, not in this one.
  await notificationsSent();
  // Auth state first: sessions and audit reference users; users can reference
  // teachers (FK), so they must go before the teacher wipe below.
  await prisma.session.deleteMany();
  await prisma.idempotentReply.deleteMany();
  await prisma.queuedItem.deleteMany();
  await prisma.studentPhotoArchive.deleteMany();
  // Attendance sheets hold on to students and classes, so they go first.
  await prisma.classAttendance.deleteMany();
  // Homework holds on to classes; notices go with it.
  await prisma.homework.deleteMany();
  await prisma.announcement.deleteMany();
  await prisma.fieldRequest.deleteMany();
  // Library rows hold on to students (they are never deleted with one).
  await prisma.libraryVisit.deleteMany();
  await prisma.libraryGrant.deleteMany();
  await prisma.libraryDayFix.deleteMany();
  await prisma.student.deleteMany();
  // Student fields: answers and memberships went with the students; the fields
  // staff added go, and the seven built-in ones are put back as the migration made them.
  await prisma.membership.deleteMany();
  await prisma.studentFieldValue.deleteMany();
  await prisma.studentField.deleteMany({ where: { builtIn: null } });
  for (const [i, key] of ["phone", "email", "fatherPhone", "motherPhone", "bloodGroup", "address", "fatherName", "dateOfBirth"].entries()) {
    await prisma.studentField.updateMany({ where: { builtIn: key }, data: { order: i + 1, showInList: false, required: false, archivedAt: null, version: 1, onCard: ["phone", "email", "fatherName"].includes(key) } });
  }
  await prisma.auditLog.deleteMany();
  await prisma.changeSet.deleteMany();
  await prisma.faceLoginConsent.deleteMany();
  await prisma.faceLoginDevice.deleteMany();
  await prisma.faceLogin.deleteMany();
  await prisma.user.deleteMany({ where: { username: { not: "dev" } } });
  // Stored files outlive their owner (owner set to null); posts holding them go first.
  await prisma.material.deleteMany();
  await prisma.storedFile.deleteMany();
  // A test may have changed dev's password; every test starts from the seeded one.
  devHash ??= await hashPassword("dev123");
  await prisma.user.updateMany({ where: { username: "dev" }, data: { passwordHash: devHash, mustChangePassword: false, isActive: true } });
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
  await prisma.faceSighting.deleteMany();
  await prisma.faceConsent.deleteMany();
  await prisma.faceEnrolment.deleteMany();
  await prisma.faceDevice.deleteMany();
  await prisma.faceSettings.deleteMany();
  await prisma.faceCounter.deleteMany();
  await prisma.message.deleteMany();
  await prisma.coverAssignment.deleteMany();
  await prisma.coverSettings.deleteMany();
  await prisma.notification.deleteMany();
  await prisma.notificationMute.deleteMany();
  await prisma.notificationSwitch.deleteMany();
  await prisma.leaveRequest.deleteMany();
  await prisma.attendanceMark.deleteMany();
  await prisma.attendanceDay.deleteMany();
  await prisma.attendanceSettings.deleteMany();
  await prisma.generationRun.deleteMany();
  await prisma.timetable.deleteMany();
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

/** The password a test gives an account it makes (long enough for the 8-character rule). */
export const pw = (username: string) => `${username}-pass-1`;

/** Log in over HTTP and return the bearer token. Defaults to the seeded dev. */
export async function loginToken(app: Express, username = "dev", password = "dev123"): Promise<string> {
  const res = await request(app).post("/api/auth/login").send({ username, password });
  if (res.status !== 200) throw new Error(`login failed for ${username}: ${res.status} ${JSON.stringify(res.body)}`);
  await skipPasswordChange(username);
  return res.body.token as string;
}

/**
 * Test accounts sign in on the seeding pattern (dev/dev123), which the server
 * marks "choose your own password first". Tests about something else clear it
 * here; the forced change itself is tested in auth.test.ts with plain requests.
 */
export async function skipPasswordChange(username: string) {
  await prisma.user.updateMany({ where: { username }, data: { mustChangePassword: false } });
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

/** For a test account in `roleKey`: a teacher row to hang it on when the role is for teachers (the system refuses a teacher account with no teacher). */
export async function teacherFields(roleKey: string, username: string): Promise<{ teacherId?: string }> {
  if (roleKey !== "teacher") return {};
  const code = username.toUpperCase();
  const t = await prisma.teacher.upsert({ where: { employeeCode: code }, create: { employeeCode: code, name: username }, update: {} });
  return { teacherId: t.id };
}
