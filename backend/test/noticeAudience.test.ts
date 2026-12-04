import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetDomain, prisma } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { allKeys, college, studentClient } from "./studentFixture.js";
import { mon } from "./weekFixture.js";
import { resetPostLimits } from "../src/services/noticeBoard.js";
import { notificationsSent } from "../src/services/notifyMany.js";

const app = createApp();
beforeEach(async () => {
  resetPostLimits();
  await resetDomain();
});
afterEach(() => { vi.useRealTimers(); });

const clock = (at: Date) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at);
};

const inbox = async (userId: string) => {
  await notificationsSent();
  return prisma.notification.findMany({ where: { userId }, select: { kind: true, title: true, link: true, subjectId: true } });
};

async function setUp() {
  const c = await college(app);
  const asha = await studentClient(app, c.asha.id);
  const bina = await studentClient(app, c.bina.id);
  const userOf = async (studentId: string) => (await prisma.studentAccount.findUniqueOrThrow({ where: { studentId } })).userId;
  return { c, asha, bina, ashaUser: await userOf(c.asha.id), binaUser: await userOf(c.bina.id) };
}

const boardOf = async (s: Awaited<ReturnType<typeof studentClient>>) => (await s.get("/api/student/home").expect(200)).body.notices as { id: string; title: string; to: { kind: string; name: string }[] }[];

describe("notices to chosen people", () => {
  it("a notice to Asha and Rohan reaches exactly them", async () => {
    const { c, asha, bina, ashaUser, binaUser } = await setUp();
    clock(mon(8, 0));
    const res = await c.office.post("/api/notice-board").send({
      title: "Meet the principal at 11", body: "Room 4, bring your file.", studentIds: [c.asha.id], teacherIds: [c.users.rohan.id],
    }).expect(201);
    const id = res.body.id as string;
    // The office sees who it went to, by name.
    expect(res.body.to.map((t: { kind: string; name: string }) => [t.kind, t.name])).toEqual([["student", "Asha Kumari (26BCA001)"], ["teacher", "Rohan"]]);

    // Asha sees it on her board, Bina does not; Asha does not see who else it went to.
    const hers = await boardOf(asha);
    expect(hers.map((n) => n.title)).toEqual(["Meet the principal at 11"]);
    expect(JSON.stringify(hers)).not.toContain("Rohan");
    expect(hers[0].to).toEqual([]);
    expect(await boardOf(bina)).toEqual([]);

    // Rohan opens it from his notification; Sara cannot.
    const forRohan = await c.rohan.get(`/api/notices/${id}`).expect(200);
    expect(forRohan.body).toMatchObject({ id, title: "Meet the principal at 11", body: "Room 4, bring your file." });
    expect(allKeys(forRohan.body).has("to")).toBe(false);
    await c.sara.get(`/api/notices/${id}`).expect(404);
    // A student's sign-in cannot use the staff read.
    expect((await asha.get(`/api/notices/${id}`)).status).toBeGreaterThanOrEqual(403);

    expect(await inbox(ashaUser)).toEqual([{ kind: "notice.posted", title: "Notice: Meet the principal at 11", link: null, subjectId: null }]);
    expect(await inbox(c.users.rohan.id)).toEqual([{ kind: "notice.posted", title: "Notice: Meet the principal at 11", link: "notice", subjectId: id }]);
    expect(await inbox(binaUser)).toEqual([]);
    expect(await inbox(c.users.sara.id)).toEqual([]);
  });

  it("a notice to a class and one student of another class reaches both, once each", async () => {
    const { c, ashaUser } = await setUp();
    const chand = await studentClient(app, c.chand.id);
    clock(mon(8, 0));
    await c.office.post("/api/notice-board").send({ title: "Sports day", classIds: [c.a.id], studentIds: [c.asha.id, c.chand.id] }).expect(201);
    expect((await boardOf(chand)).map((n) => n.title)).toEqual(["Sports day"]);
    expect(await inbox(ashaUser)).toHaveLength(1);
  });

  it("an unknown student or teacher id is refused 422", async () => {
    const { c } = await setUp();
    clock(mon(8, 0));
    await c.office.post("/api/notice-board").send({ title: "x", studentIds: ["nobody"] }).expect(422);
    await c.office.post("/api/notice-board").send({ title: "x", teacherIds: ["nobody"] }).expect(422);
    // A student's sign-in is not a teacher.
    const anyStudentUser = (await prisma.studentAccount.findFirstOrThrow()).userId;
    await c.office.post("/api/notice-board").send({ title: "x", teacherIds: [anyStudentUser] }).expect(422);
    // A student who left is not on the list.
    await prisma.student.update({ where: { id: c.bina.id }, data: { status: "LEFT" } });
    await c.office.post("/api/notice-board").send({ title: "x", studentIds: [c.bina.id] }).expect(422);
    expect(await prisma.announcement.count()).toBe(0);
  });

  it("the people search needs notices.manage and gives no contacts", async () => {
    const { c } = await setUp();
    await c.sara.get("/api/notice-board/people?q=ash").expect(403);
    const r = await c.office.get("/api/notice-board/people?q=ash").expect(200);
    expect(r.body.students.map((s: { name: string }) => s.name)).toEqual(["Asha Kumari"]);
    expect(r.body.students[0]).toMatchObject({ id: c.asha.id, rollNo: "26BCA001" });
    const byRoll = await c.office.get("/api/notice-board/people?q=26bca003").expect(200);
    expect(byRoll.body.students.map((s: { name: string }) => s.name)).toEqual(["Chand Oraon"]);
    const t = await c.office.get("/api/notice-board/people?q=roh").expect(200);
    expect(t.body.teachers).toEqual([{ id: c.users.rohan.id, name: "Rohan" }]);
    for (const k of allKeys([r.body, t.body])) expect(["students", "teachers", "id", "name", "rollNo", "className"]).toContain(k);
    // Too short to search: nothing, not everyone.
    expect((await c.office.get("/api/notice-board/people?q=a").expect(200)).body).toEqual({ students: [], teachers: [] });
  });

  it("old stream and class notices still show and change as before", async () => {
    const { c, asha } = await setUp();
    clock(mon(8, 0));
    const res = await c.office.post("/api/notice-board").send({ title: "Fees", classIds: [c.a.id] }).expect(201);
    expect(res.body.to.map((t: { kind: string }) => t.kind)).toEqual(["class"]);
    expect((await boardOf(asha)).map((n) => n.title)).toEqual(["Fees"]);
    expect((await boardOf(asha))[0].to.map((t) => t.kind)).toEqual(["class"]);
    // Changing to one teacher takes it off Asha's board.
    await c.office.patch(`/api/notice-board/${res.body.id}`).send({ classIds: [], teacherIds: [c.users.sara.id] }).expect(200);
    expect(await boardOf(asha)).toEqual([]);
    await c.sara.get(`/api/notices/${res.body.id}`).expect(200);
  });

  it("all students and one teacher: every student and that teacher", async () => {
    const { c, bina, binaUser } = await setUp();
    clock(mon(8, 0));
    const res = await c.office.post("/api/notice-board").send({ title: "Holiday", everyone: true, classIds: [c.a.id], teacherIds: [c.users.meena.id] }).expect(201);
    expect(res.body.everyone).toBe(true);
    expect(res.body.to.map((t: { kind: string }) => t.kind)).toEqual(["teacher"]);
    expect((await boardOf(bina)).map((n) => n.title)).toEqual(["Holiday"]);
    expect(await inbox(binaUser)).toHaveLength(1);
    expect(await inbox(c.users.meena.id)).toHaveLength(1);
    expect(await inbox(c.users.rohan.id)).toEqual([]);
  });

  it("a teacher's list holds only notices sent to them that are still up", async () => {
    const { c } = await setUp();
    clock(mon(8, 0));
    await c.office.post("/api/notice-board").send({ title: "Staff meeting", teacherIds: [c.users.rohan.id], until: "2026-09-22" }).expect(201);
    await c.office.post("/api/notice-board").send({ title: "For Sara", teacherIds: [c.users.sara.id] }).expect(201);
    await c.office.post("/api/notice-board").send({ title: "Every student", everyone: true }).expect(201);
    const mine = await c.rohan.get("/api/notices").expect(200);
    expect(mine.body.notices.map((n: { title: string }) => n.title)).toEqual(["Staff meeting"]);
    expect(allKeys(mine.body).has("to")).toBe(false);
    clock(new Date(2026, 8, 23, 8, 0));
    expect((await c.rohan.get("/api/notices").expect(200)).body.notices).toEqual([]);
  });
});
