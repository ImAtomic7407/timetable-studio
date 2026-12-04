import { beforeEach, describe, expect, it, vi, afterEach } from "vitest";
import request from "supertest";
import { resetDomain, prisma } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { college, studentClient, allKeys } from "./studentFixture.js";
import { resetDoubtLimits, refFor, cleanText } from "../src/services/doubts.js";
import { topicsFor } from "../src/services/live.js";
import { SEED_GRANTS, DEFAULT_ROLES } from "../src/auth/permissions.js";
import { recent, resetLogForTests } from "../src/log/logger.js";

const app = createApp();
beforeEach(async () => {
  resetDoubtLimits();
  resetLogForTests();
  await resetDomain();
});
afterEach(() => vi.useRealTimers());

const FORBIDDEN_KEYS = ["phone", "email", "username", "userId", "teacherId", "authorUserId", "passwordHash"];

/** Asha asks Sara; returns what both sides hold. */
async function ask(text = "What is a pointer?") {
  const c = await college(app);
  const asha = await studentClient(app, c.asha.id);
  const list = (await asha.get("/api/student/doubts").expect(200)).body;
  const saraRef = list.teachers.find((t: { name: string }) => t.name === "Ms. Sara").ref;
  const sent = (await asha.post("/api/student/doubts").send({ ref: saraRef, text }).expect(201)).body;
  return { c, asha, saraRef, sent };
}

describe("doubts: student to teacher", () => {
  it("lists the teachers of the class by an opaque ref, and the teacher sees the message with the class", async () => {
    const { c, sent, saraRef } = await ask();
    expect(saraRef).toBe(refFor(c.asha.id, c.users.sara.teacherId!));
    expect(sent.messages).toHaveLength(1);
    const seen = (await c.sara.get("/api/doubts").expect(200)).body;
    expect(seen.new).toHaveLength(1);
    expect(seen.new[0]).toMatchObject({ studentName: "Asha Kumari", rollNo: "26BCA001", text: "What is a pointer?", unread: true });
    expect(seen.classes[0].threads).toHaveLength(1);
    // The teacher never gets the student's phone.
    expect(JSON.stringify(seen)).not.toContain("9876500001");
    const thread = (await c.sara.get(`/api/doubts/${sent.id}`).expect(200)).body;
    expect(JSON.stringify(thread)).not.toContain("9876500001");
    expect(thread.student).toMatchObject({ name: "Asha Kumari", className: "BCA 1st sem · A" });
    // Rohan is a teacher of the same class but has nothing.
    expect((await c.rohan.get("/api/doubts").expect(200)).body.new).toEqual([]);
  });

  it("the teacher replies, marks answered, and a new student message brings it back to New", async () => {
    const { c, asha, saraRef, sent } = await ask();
    await c.sara.post(`/api/doubts/${sent.id}`).send({ text: "It holds an address." }).expect(201);
    const mine = (await asha.get(`/api/student/doubts/${sent.id}`).expect(200)).body;
    expect(mine.messages.map((m: { mine: boolean }) => m.mine)).toEqual([true, false]);
    await c.sara.post(`/api/doubts/${sent.id}/answered`).expect(200);
    expect((await c.sara.get("/api/doubts").expect(200)).body.new).toEqual([]);
    await asha.post("/api/student/doubts").send({ ref: saraRef, text: "Thanks, and arrays?" }).expect(201);
    expect((await c.sara.get("/api/doubts").expect(200)).body.new).toHaveLength(1);
  });

  it("the student's JSON has no phone, email, username, user id or teacher id anywhere", async () => {
    const { c, asha, sent } = await ask();
    await c.sara.post(`/api/doubts/${sent.id}`).send({ text: "Reply" }).expect(201);
    const bodies = [
      (await asha.get("/api/student/doubts").expect(200)).body,
      (await asha.get(`/api/student/doubts/${sent.id}`).expect(200)).body,
      sent,
    ];
    for (const b of bodies) {
      const keys = allKeys(b);
      for (const k of FORBIDDEN_KEYS) expect(keys.has(k), k).toBe(false);
      const text = JSON.stringify(b);
      expect(text).not.toContain(c.users.sara.id);
      expect(text).not.toContain(c.users.sara.teacherId!);
    }
  });

  it("refuses a forged or someone else's ref, and a teacher who does not teach the class", async () => {
    const { c, asha, saraRef } = await ask();
    const bina = await studentClient(app, c.bina.id);
    // Asha's ref worked out for Bina does not work for Bina.
    await bina.post("/api/student/doubts").send({ ref: saraRef, text: "Using Asha's handle" }).expect(404);
    await asha.post("/api/student/doubts").send({ ref: "AAAAAAAAAAAAAAAA", text: "Forged" }).expect(404);
    await asha.post("/api/student/doubts").send({ ref: c.users.sara.teacherId, text: "A raw teacher id" }).expect(404);
    // Meena teaches nobody; her ref (worked out correctly) is still refused.
    await asha.post("/api/student/doubts").send({ ref: refFor(c.asha.id, c.users.meena.teacherId!), text: "Hello" }).expect(404);
    // Chand (2 A) is not taught by Sara.
    const chand = await studentClient(app, c.chand.id);
    await chand.post("/api/student/doubts").send({ ref: refFor(c.chand.id, c.users.sara.teacherId!), text: "Hello" }).expect(404);
    expect(await prisma.doubtThread.count({ where: { studentId: { not: c.asha.id } } })).toBe(0);
  });

  it("a student cannot read another student's thread, nor a teacher another teacher's", async () => {
    const { c, sent } = await ask();
    const bina = await studentClient(app, c.bina.id);
    await bina.get(`/api/student/doubts/${sent.id}`).expect(404);
    await c.rohan.get(`/api/doubts/${sent.id}`).expect(404);
    await c.rohan.post(`/api/doubts/${sent.id}`).send({ text: "Hi" }).expect(404);
    await c.rohan.post(`/api/doubts/${sent.id}/answered`).expect(404);
    await c.rohan.post(`/api/doubts/${sent.id}/pause`).send({ days: 7 }).expect(404);
    await c.rohan.get(`/api/doubts/${sent.id}/photo`).expect(404);
    expect(await prisma.doubtMessage.count()).toBe(1);
  });

  it("only a teacher account with the permission reaches the teacher side", async () => {
    const { c } = await ask();
    await c.office.get("/api/doubts").expect(403);
    const asha = await studentClient(app, c.asha.id);
    await asha.get("/api/doubts").expect(403);
    await request(app).get("/api/doubts").expect(401);
    // Dev holds the permission but is no teacher, so there is nothing to answer as.
    await c.dev.get("/api/doubts").expect(403);
  });

  it("refuses an empty, too long or wrongly shaped message and strips control characters", async () => {
    const { asha, saraRef } = await ask();
    await asha.post("/api/student/doubts").send({ ref: saraRef, text: "   " }).expect(422);
    await asha.post("/api/student/doubts").send({ ref: saraRef, text: "a".repeat(2001) }).expect(422);
    await asha.post("/api/student/doubts").send({ ref: saraRef, text: 5 }).expect(422);
    await asha.post("/api/student/doubts").send({ ref: saraRef, text: "ok", teacherId: "x" }).expect(422);
    expect(cleanText("  hi\u0000 th\u0007ere\r\nnext​ ")).toBe("hi there\nnext​");
    const t = (await asha.post("/api/student/doubts").send({ ref: saraRef, text: "a".repeat(2000) }).expect(201)).body;
    expect(t.messages.at(-1).text).toHaveLength(2000);
  });

  it("a paused student is refused until the teacher lets them write again", async () => {
    const { c, asha, saraRef, sent } = await ask();
    await c.sara.post(`/api/doubts/${sent.id}/pause`).send({ days: 3 }).expect(422);
    await c.sara.post(`/api/doubts/${sent.id}/pause`).send({ days: 7 }).expect(200);
    const refused = await asha.post("/api/student/doubts").send({ ref: saraRef, text: "Please?" }).expect(403);
    expect(JSON.stringify(refused.body)).toMatch(/paused/i);
    expect((await asha.get("/api/student/doubts").expect(200)).body.threads[0].paused).toBe(true);
    await c.sara.post(`/api/doubts/${sent.id}/pause`).send({ days: 0 }).expect(200);
    await asha.post("/api/student/doubts").send({ ref: saraRef, text: "Please?" }).expect(201);
  });

  it("a teacher who no longer teaches the class stays readable but cannot be written to", async () => {
    const { c, asha, saraRef, sent } = await ask();
    const tt = await prisma.timetable.findFirstOrThrow();
    const cells = tt.cells as Record<string, any>;
    for (const k of Object.keys(cells)) if (cells[k].teacherId === "ms-sara") cells[k].teacherId = "mr-rohan";
    await prisma.timetable.update({ where: { id: tt.id }, data: { cells } });
    const list = (await asha.get("/api/student/doubts").expect(200)).body;
    expect(list.threads[0].canWrite).toBe(false);
    expect(list.teachers.map((t: { name: string }) => t.name)).not.toContain("Ms. Sara");
    expect((await asha.get(`/api/student/doubts/${sent.id}`).expect(200)).body.messages).toHaveLength(1);
    await asha.post("/api/student/doubts").send({ ref: saraRef, text: "Still there?" }).expect(404);
    // The teacher can still read it.
    await c.sara.get(`/api/doubts/${sent.id}`).expect(200);
  });

  it("limits a student to 10 in 10 minutes (then 429), and a teacher to 120 an hour", async () => {
    const { c, asha, saraRef, sent } = await ask();
    for (let i = 0; i < 9; i++) await asha.post("/api/student/doubts").send({ ref: saraRef, text: `q${i}` }).expect(201);
    await asha.post("/api/student/doubts").send({ ref: saraRef, text: "one too many" }).expect(429);
    for (let i = 0; i < 120; i++) await c.sara.post(`/api/doubts/${sent.id}`).send({ text: `a${i}` }).expect(201);
    await c.sara.post(`/api/doubts/${sent.id}`).send({ text: "too many" }).expect(429);
  });

  it("a student who has left cannot be written to, but the teacher keeps the thread", async () => {
    const { c, sent } = await ask();
    await prisma.student.update({ where: { id: c.asha.id }, data: { status: "LEFT" } });
    await c.sara.post(`/api/doubts/${sent.id}`).send({ text: "Hello" }).expect(403);
    expect(await prisma.doubtThread.count()).toBe(1);
  });
});

describe("doubts: viewing as", () => {
  it("staff viewing as the student or the teacher can read no body and write nothing", async () => {
    const { c, sent, saraRef } = await ask();
    // As the student.
    const vs = (await c.dev.post(`/api/student-accounts/${c.asha.id}/view-as`).expect(200)).body;
    const asStudent = (m: "get" | "post", u: string) => request(app)[m](u).set("Authorization", `Bearer ${vs.token}`);
    const list = (await asStudent("get", "/api/student/doubts").expect(200)).body;
    expect(list.threads).toEqual([]);
    expect(list.counts).toEqual({ threads: 1, unread: 0 });
    expect(JSON.stringify(list)).not.toContain("pointer");
    await asStudent("get", `/api/student/doubts/${sent.id}`).expect(403);
    await asStudent("post", "/api/student/doubts").send({ ref: saraRef, text: "Impersonating" }).expect(403);
    await asStudent("get", "/api/student/card").expect(403);
    // As the teacher.
    const vt = (await c.dev.post(`/api/auth/impersonate/${c.users.sara.id}`).expect(200)).body;
    const asTeacher = (m: "get" | "post", u: string) => request(app)[m](u).set("Authorization", `Bearer ${vt.token}`);
    const tl = (await asTeacher("get", "/api/doubts").expect(200)).body;
    expect(tl.new).toEqual([]);
    expect(tl.counts).toMatchObject({ threads: 1, new: 1 });
    expect(JSON.stringify(tl)).not.toContain("pointer");
    await asTeacher("get", `/api/doubts/${sent.id}`).expect(403);
    await asTeacher("get", `/api/doubts/${sent.id}/photo`).expect(403);
    await asTeacher("post", `/api/doubts/${sent.id}`).send({ text: "Impersonating" }).expect(403);
    await asTeacher("post", `/api/doubts/${sent.id}/answered`).expect(403);
    await asTeacher("post", `/api/doubts/${sent.id}/pause`).send({ days: 7 }).expect(403);
    expect(await prisma.doubtMessage.count()).toBe(1);
    // The thread was never marked read by the viewers.
    const row = await prisma.doubtThread.findFirstOrThrow();
    expect(row.teacherReadAt).toBeNull();
  });
});

describe("doubts: logs, live and permission", () => {
  it("message text never reaches the log", async () => {
    const { c, sent } = await ask("SECRET-QUESTION-TEXT");
    await c.sara.post(`/api/doubts/${sent.id}`).send({ text: "SECRET-ANSWER-TEXT" }).expect(201);
    await c.sara.get("/api/doubts").expect(200);
    const log = JSON.stringify(recent());
    expect(log).not.toContain("SECRET-QUESTION-TEXT");
    expect(log).not.toContain("SECRET-ANSWER-TEXT");
  });

  it("student and doubt writes are not announced to everyone", () => {
    expect(topicsFor("/api/student/doubts")).toEqual([]);
    expect(topicsFor("/api/student/requests/abc")).toEqual([]);
    expect(topicsFor("/api/doubts/abc")).toEqual([]);
    expect(topicsFor("/api/doubts/abc/pause")).toEqual([]);
  });

  it("the teacher role holds doubts.answer through a dated grant, and the registrar does not", () => {
    expect(SEED_GRANTS.some((g) => g.roleKey === "teacher" && g.permissions.includes("doubts.answer"))).toBe(true);
    expect(DEFAULT_ROLES.find((r) => r.key === "teacher")!.permissions).toContain("doubts.answer");
    expect(DEFAULT_ROLES.find((r) => r.key === "registrar")!.permissions).not.toContain("doubts.answer");
  });
});
