import { beforeEach, describe, expect, it } from "vitest";
import { resetDomain, authed, prisma } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { account } from "./weekFixture.js";
import * as users from "../src/services/users.js";
import * as studentAccounts from "../src/services/studentAccounts.js";

const app = createApp();
beforeEach(resetDomain);

const roleId = async (key: string) => (await prisma.role.findUniqueOrThrow({ where: { key } })).id;

describe("account kinds", () => {
  it("a staff account gets its own staff row; a teacher account links to its teacher", async () => {
    const office = await users.createUser({ username: "office", name: "Office Desk", roleId: await roleId("registrar"), designation: "Office assistant" });
    expect(office).toMatchObject({ kind: "STAFF", teacherId: null, staffId: expect.any(String) });
    expect(await prisma.staff.findUniqueOrThrow({ where: { id: office!.staffId! } })).toMatchObject({ name: "Office Desk", designation: "Office assistant", status: "CURRENT" });

    const t = await prisma.teacher.create({ data: { employeeCode: "ASHA", name: "Asha" } });
    const asha = await users.createUser({ username: "asha", name: "Asha", roleId: await roleId("teacher"), teacherId: t.id });
    expect(asha).toMatchObject({ kind: "TEACHER", teacherId: t.id, teacherCode: "ASHA", staffId: null });
  });

  it("refuses a role kept for another kind of account", async () => {
    await expect(users.createUser({ username: "x", name: "X", roleId: await roleId("teacher") })).rejects.toMatchObject({ status: 422, message: /for teacher accounts/ });
    await expect(users.createUser({ username: "y", name: "Y", roleId: await roleId("student") })).rejects.toMatchObject({ status: 403 });
    const office = await account("office", "registrar");
    await expect(users.updateUser(office.id, { roleId: await roleId("teacher") })).rejects.toMatchObject({ status: 422 });
  });

  it("an account never changes kind, but a teacher's account can be moved to the right teacher", async () => {
    const office = await account("office", "registrar");
    const t = await prisma.teacher.create({ data: { employeeCode: "B", name: "B" } });
    await expect(users.updateUser(office.id, { teacherId: t.id })).rejects.toMatchObject({ status: 422, message: /stays the kind/ });

    const sara = await account("sara", "teacher", "SARA");
    await expect(users.updateUser(sara.id, { teacherId: null })).rejects.toMatchObject({ status: 422 });
    const moved = await users.updateUser(sara.id, { teacherId: t.id });
    expect(moved).toMatchObject({ teacherId: t.id, teacherCode: "B" });
  });

  it("the database refuses a link that does not match the account's kind, and a kind change under a link", async () => {
    const office = await account("office", "registrar");
    const t = await prisma.teacher.create({ data: { employeeCode: "C", name: "C" } });
    await expect(prisma.teacherAccount.create({ data: { userId: office.id, teacherId: t.id } })).rejects.toThrow(/TeacherAccount_userId_kind_fkey|Foreign key/);
    await expect(prisma.$executeRaw`INSERT INTO "TeacherAccount" ("userId", "kind", "teacherId") VALUES (${office.id}, 'STAFF', ${t.id})`).rejects.toThrow(/TeacherAccount_kind_check/);
    await expect(prisma.user.update({ where: { id: office.id }, data: { kind: "TEACHER" } })).rejects.toThrow(/StaffAccount_kind_check/);
  });

  it("the staff list leaves students out; staff actions refuse a student's sign-in", async () => {
    const stream = await prisma.stream.create({ data: { code: "BCA", name: "BCA", durationYears: 3 } });
    const section = await prisma.section.create({ data: { streamId: stream.id, yearNumber: 1, label: "A" } });
    const dev = await authed(app);
    const kid = (await dev.post("/api/students").send({ name: "Kid", sectionId: section.id }).expect(201)).body as { id: string };
    const me = await prisma.user.findUniqueOrThrow({ where: { username: "dev" } });
    await studentAccounts.ensureAccount(me.id, kid.id);
    const link = await prisma.studentAccount.findUniqueOrThrow({ where: { studentId: kid.id }, include: { user: true } });
    expect(link.user.kind).toBe("STUDENT");

    const list = (await dev.get("/api/users").expect(200)).body as { id: string; kind: string }[];
    expect(list.some((u) => u.id === link.userId)).toBe(false);
    await expect(users.resetPassword(link.userId)).rejects.toMatchObject({ status: 403 });
  });
});
