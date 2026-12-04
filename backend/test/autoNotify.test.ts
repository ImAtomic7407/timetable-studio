import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { resetDomain, prisma } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { college, studentClient } from "./studentFixture.js";
import { markIn, mon, MONDAY } from "./weekFixture.js";
import { resetPostLimits } from "../src/services/noticeBoard.js";
import { resetDoubtLimits } from "../src/services/doubts.js";
import { openSheet, resetScanLimits, scan, setMark } from "../src/services/classAttendance.js";
import { makePass } from "../src/services/studentPass.js";
import { create as shareMaterial } from "../src/services/materials.js";
import { receiveUpload } from "../src/services/uploads.js";
import { notificationsSent, notifyLater, NOTIFY_CHUNK } from "../src/services/notifyMany.js";
import { recent, resetLogForTests } from "../src/log/logger.js";

const app = createApp();
const store = mkdtempSync(path.join(tmpdir(), "auto-notify-"));
beforeAll(() => { process.env.MATERIAL_DIR = store; });
afterAll(() => { rmSync(store, { recursive: true, force: true }); delete process.env.MATERIAL_DIR; });
beforeEach(async () => {
  resetPostLimits();
  resetDoubtLimits();
  resetScanLimits();
  resetLogForTests();
  await resetDomain();
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const clock = (at: Date) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at);
};

/** The fixture college, every student with a sign-in (only students with one can be told). */
async function withAccounts() {
  const c = await college(app);
  const asha = await studentClient(app, c.asha.id);
  await studentClient(app, c.bina.id);
  await studentClient(app, c.chand.id);
  const userOf = async (studentId: string) => (await prisma.studentAccount.findUniqueOrThrow({ where: { studentId } })).userId;
  const ids = { asha: await userOf(c.asha.id), bina: await userOf(c.bina.id), chand: await userOf(c.chand.id) };
  return { c, ids, ashaClient: asha };
}

const inbox = async (userId: string) => {
  await notificationsSent();
  return prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: "asc" }, select: { kind: true, title: true, body: true } });
};

describe("automatic notifications", () => {
  it("homework tells the class's current students and nobody else", async () => {
    const { c, ids } = await withAccounts();
    await prisma.student.update({ where: { id: c.bina.id }, data: { status: "LEFT" } });
    clock(mon(8, 0));
    await c.sara.post("/api/class-board/homework").send({ classId: "bca1a", subjectId: "c", title: "Read chapter 3", dueDate: MONDAY }).expect(201);
    expect(await inbox(ids.asha)).toEqual([{ kind: "homework.posted", title: "Homework in Programming in C", body: "Due Mon 21 Sep" }]);
    expect(await inbox(ids.bina)).toEqual([]);
    expect(await inbox(ids.chand)).toEqual([]);
    expect(await inbox(c.users.sara.id)).toEqual([]);
  });

  it("refused homework tells nobody", async () => {
    const { c, ids } = await withAccounts();
    clock(mon(8, 0));
    await c.sara.post("/api/class-board/homework").send({ classId: "bca1a", subjectId: "m", title: "Not my subject", dueDate: MONDAY }).expect(422);
    await c.meena.post("/api/class-board/homework").send({ classId: "bca1a", subjectId: "c", title: "Not my class", dueDate: MONDAY }).expect(403);
    expect(await inbox(ids.asha)).toEqual([]);
  });

  it("marking present tells the student once; a changed mark does not tell again", async () => {
    const { c, ids } = await withAccounts();
    await markIn("ms-sara", "Ms. Sara", mon(8, 45));
    const sara = c.users.sara.id;
    const sheet = await openSheet(sara, { date: MONDAY, period: 1, classId: "bca1a" }, mon(9, 2));
    expect((await scan(sara, sheet.id, makePass(c.asha.rollNo, 1), mon(9, 3))).result).toBe("marked");
    await setMark(sara, sheet.id, c.asha.id, false, mon(9, 4));
    await setMark(sara, sheet.id, c.asha.id, true, mon(9, 5));
    expect(await inbox(ids.asha)).toEqual([{ kind: "attendance.present", title: "Marked present in Programming in C, period 1", body: "" }]);
    // By hand: the first mark tells; marking absent tells nothing.
    await setMark(sara, sheet.id, c.bina.id, true, mon(9, 6));
    expect(await inbox(ids.bina)).toHaveLength(1);
    expect(await inbox(ids.chand)).toEqual([]);
  });

  it("a notice to everyone is saved even when telling people fails", async () => {
    const { c, ids } = await withAccounts();
    clock(mon(8, 0));
    const spy = vi.spyOn(prisma.notification, "createMany").mockRejectedValueOnce(new Error("database went away"));
    await c.office.post("/api/notice-board").send({ title: "College closed on Friday", everyone: true }).expect(201);
    await notificationsSent();
    expect(spy).toHaveBeenCalled();
    expect(recent().some((e) => e.ev === "notify.failed")).toBe(true);
    expect(await prisma.announcement.count()).toBe(1);
    // The next one goes through, to every current student.
    await c.office.post("/api/notice-board").send({ title: "Sports day", everyone: true }).expect(201);
    for (const id of [ids.asha, ids.bina, ids.chand]) expect(await inbox(id)).toEqual([{ kind: "notice.posted", title: "Notice: Sports day", body: "" }]);
  });

  it("a class notice tells only that class; a long heading is cut", async () => {
    const { c, ids } = await withAccounts();
    clock(mon(8, 0));
    const long = "Bring your lab record and the signed practical file to the lab before the end of the week please";
    await c.sara.post("/api/class-board/notices").send({ title: long, classIds: ["bca1a"] }).expect(201);
    const [n] = await inbox(ids.asha);
    expect(n.title).toBe(`Notice: ${long.slice(0, 79)}…`);
    expect(await inbox(ids.chand)).toEqual([]);
  });

  it("people are told in chunks", async () => {
    const spy = vi.spyOn(prisma.notification, "createMany").mockResolvedValue({ count: 0 });
    vi.spyOn(prisma.notificationMute, "findMany").mockResolvedValue([]);
    const many = Array.from({ length: NOTIFY_CHUNK * 2 + 5 }, (_, i) => `u${i}`);
    notifyLater(many, { kind: "notice.posted", title: "Notice: test" });
    await notificationsSent();
    expect(spy.mock.calls.map((call) => (call[0] as { data: unknown[] }).data.length)).toEqual([NOTIFY_CHUNK, NOTIFY_CHUNK, 5]);
  });

  it("material tells only the chosen classes, naming the subject", async () => {
    const { c, ids } = await withAccounts();
    const sara = c.users.sara.id;
    const up = await receiveUpload(sara, "pointers.pdf", Buffer.from("%PDF-1.4 pointers"));
    await shareMaterial(sara, { title: "Pointers", classIds: ["bca1a"], files: [{ uploadId: up.id }] });
    expect(await inbox(ids.asha)).toEqual([{ kind: "material.shared", title: "New study material in Programming in C", body: "Pointers" }]);
    expect(await inbox(ids.chand)).toEqual([]);
    // Rohan teaches 1 A two subjects, so the line names him instead.
    const rohan = c.users.rohan.id;
    const up2 = await receiveUpload(rohan, "sets.pdf", Buffer.from("%PDF-1.4 sets"));
    await shareMaterial(rohan, { title: "Sets", classIds: ["bca1a"], files: [{ uploadId: up2.id }] });
    expect((await inbox(ids.bina)).map((n) => n.title)).toEqual(["New study material in Programming in C", "New study material from Mr. Rohan"]);
  });

  it("a doubt tells its teacher once; the answer tells the student once", async () => {
    const { c, ids, ashaClient } = await withAccounts();
    const list = (await ashaClient.get("/api/student/doubts").expect(200)).body;
    const ref = list.teachers.find((t: { name: string }) => t.name === "Ms. Sara").ref;
    const sent = (await ashaClient.post("/api/student/doubts").send({ ref, text: "What is a pointer?" }).expect(201)).body;
    await ashaClient.post("/api/student/doubts").send({ ref, text: "And an array?" }).expect(201);
    expect(await inbox(c.users.sara.id)).toEqual([{ kind: "doubt.asked", title: "Asha Kumari asked a doubt in Programming in C", body: "" }]);
    expect(await inbox(c.users.rohan.id)).toEqual([]);
    await c.sara.post(`/api/doubts/${sent.id}`).send({ text: "It holds an address." }).expect(201);
    await c.sara.post(`/api/doubts/${sent.id}`).send({ text: "Arrays next class." }).expect(201);
    expect(await inbox(ids.asha)).toEqual([{ kind: "doubt.answered", title: "Ms. Sara answered your doubt", body: "" }]);
    expect(await inbox(ids.bina)).toEqual([]);
    // Asking again after the answer tells the teacher again.
    await ashaClient.post("/api/student/doubts").send({ ref, text: "Thanks, one more" }).expect(201);
    expect(await inbox(c.users.sara.id)).toHaveLength(2);
  });

  it("no notification holds a phone number, a notice's words or a doubt's words", async () => {
    const { c, ashaClient } = await withAccounts();
    clock(mon(8, 0));
    await c.office.post("/api/notice-board").send({ title: "Fees", body: "Pay at the counter or call 9876500001", everyone: true }).expect(201);
    await c.sara.post("/api/class-board/homework").send({ classId: "bca1a", subjectId: "c", title: "Read", details: "Call 9876500002 if stuck", dueDate: MONDAY }).expect(201);
    const list = (await ashaClient.get("/api/student/doubts").expect(200)).body;
    await ashaClient.post("/api/student/doubts").send({ ref: list.teachers[0].ref, text: "My number is 9876500003" }).expect(201);
    await notificationsSent();
    const all = await prisma.notification.findMany({ select: { title: true, body: true } });
    expect(all.length).toBeGreaterThan(3);
    const text = JSON.stringify(all);
    expect(text).not.toMatch(/\d{10}/);
    expect(text).not.toMatch(/counter|stuck|My number/);
  });
});
