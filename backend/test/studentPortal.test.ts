import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import request from "supertest";
import { resetDomain, authed, prisma, loginToken } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { account, mon, publishSmallWeek, MONDAY } from "./weekFixture.js";
import { hashPassword } from "../src/auth/password.js";
import { syncCatalog } from "../src/services/classCatalog.js";
import { resetPassword } from "../src/services/studentAccounts.js";
import { create as shareMaterial } from "../src/services/materials.js";
import { receiveUpload } from "../src/services/uploads.js";
import { checkPostLimit, resetPostLimits } from "../src/services/noticeBoard.js";
import { recent, resetLogForTests } from "../src/log/logger.js";
import { _store, clearCache } from "../src/cache/index.js";

const app = createApp();
const store = mkdtempSync(path.join(tmpdir(), "portal-test-"));
beforeAll(() => { process.env.MATERIAL_DIR = store; });
afterAll(() => { rmSync(store, { recursive: true, force: true }); delete process.env.MATERIAL_DIR; });
beforeEach(async () => {
  resetPostLimits();
  await resetDomain();
  for (const f of readdirSync(store)) rmSync(path.join(store, f));
});
afterEach(() => vi.useRealTimers());

/** The server's clock, for requests. */
const clock = (at: Date) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at);
};
const TUESDAY = "2026-09-22";
const WEDNESDAY = "2026-09-23";
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
type Client = Awaited<ReturnType<typeof authed>>;

/**
 * The small week plus BCA 2 A: Sara teaches C to 1 A (Monday periods 1 and 3),
 * Rohan Maths to 1 A (Monday 2) and C (Tuesday 1), and Maths to 2 A (Wednesday 1).
 * Meena teaches nothing. Asha and Bina are in 1 A, Chand in 2 A.
 */
async function college() {
  const tt = await publishSmallWeek();
  const config = tt.config as any;
  config.sections.push({ id: "bca2a", name: "BCA 3rd sem · A", program: "bca", year: 2, section: "A" });
  const cells = tt.cells as any;
  cells["bca2a|Wednesday|1"] = { subjectId: "m", teacherId: "mr-rohan", roomId: "r1", locked: false, note: "" };
  await prisma.timetable.update({ where: { id: tt.id }, data: { config, cells } });
  await syncCatalog();
  const a = await prisma.section.findFirstOrThrow({ where: { yearNumber: 1, label: "A" } });
  const b = await prisma.section.findFirstOrThrow({ where: { yearNumber: 2, label: "A" } });
  const student = async (serial: number, name: string, sectionId: string) => {
    const s = await prisma.student.create({
      data: { rollNo: `26BCA${String(serial).padStart(3, "0")}`, admissionYear: 2026, serial, name, sectionId, phone: `98765${String(serial).padStart(5, "0")}` },
    });
    await prisma.studentPlacement.create({ data: { studentId: s.id, sectionId, fromDay: day("2026-09-01") } });
    return s;
  };
  const asha = await student(1, "Asha Kumari", a.id);
  const bina = await student(2, "Bina Das", a.id);
  const chand = await student(3, "Chand Oraon", b.id);
  const staff: Record<string, Client> = {};
  for (const [name, code] of [["sara", "SARA"], ["rohan", "ROHAN"], ["meena", "MEENA"]]) {
    const u = await account(name, "teacher", code);
    await prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(`${name}12345`) } });
    staff[name] = await authed(app, name, `${name}12345`);
  }
  const office = await account("office", "registrar");
  await prisma.user.update({ where: { id: office.id }, data: { passwordHash: await hashPassword("office12345") } });
  staff.office = await authed(app, "office", "office12345");
  const stream = await prisma.stream.findFirstOrThrow({ where: { code: "BCA" } });
  return { a, b, asha, bina, chand, stream, ...staff } as { a: typeof a; b: typeof b; asha: typeof asha; bina: typeof bina; chand: typeof chand; stream: typeof stream; sara: Client; rohan: Client; meena: Client; office: Client };
}

/** A student's own sign-in. */
async function signIn(studentId: string) {
  const dev = await prisma.user.findUniqueOrThrow({ where: { username: "dev" } });
  const { username, password } = await resetPassword(dev.id, studentId);
  const token = await loginToken(app, username, password);
  return (url: string) => request(app).get(url).set("Authorization", `Bearer ${token}`);
}

const homework = (t: Client, o: Record<string, unknown>) =>
  t.post("/api/class-board/homework").send({ classId: "bca1a", subjectId: "c", title: "Read chapter 3", dueDate: MONDAY, ...o });

describe("the class board: what a teacher can post for", () => {
  it("lists the classes and subjects a teacher teaches, with the next days they have each one", async () => {
    const { sara, rohan } = await college();
    clock(mon(10, 0));
    const mine = (await sara.get("/api/class-board/classes").expect(200)).body;
    // Period 3 is still ahead today, so today is the first chip.
    expect(mine.classes).toEqual([{ id: "bca1a", name: "BCA 1st sem · A", stream: "BCA", year: 1, sectionId: expect.any(String), subjects: [{ id: "c", name: "Programming in C", kind: "theory", next: [MONDAY, "2026-09-28", "2026-10-05"] }] }]);
    // A class notice names the class by the same id, so the teacher's screen can tick it again.
    const n = (await sara.post("/api/class-board/notices").send({ title: "Lab record", classIds: ["bca1a"] }).expect(201)).body;
    expect(n.to).toEqual([{ kind: "class", id: mine.classes[0].sectionId, name: "BCA 1st sem · A" }]);
    const his = (await rohan.get("/api/class-board/classes").expect(200)).body;
    expect(his.classes.map((c: { id: string }) => c.id)).toEqual(["bca1a", "bca2a"]);
    expect(his.classes[0].subjects.map((s: { id: string }) => s.id).sort()).toEqual(["c", "m"]);
  });

  it("refuses a class or subject the teacher does not teach, and a teacher with no classes", async () => {
    const { sara, meena } = await college();
    clock(mon(8, 0));
    await homework(sara, { subjectId: "m" }).expect(422);
    await homework(sara, { classId: "bca2a", subjectId: "m" }).expect(422);
    await homework(sara, { classId: "nope" }).expect(422);
    await homework(meena, {}).expect(403);
    expect((await meena.get("/api/class-board/classes").expect(200)).body.classes).toEqual([]);
    await meena.post("/api/class-board/notices").send({ title: "Hello", classIds: ["bca1a"] }).expect(403);
    await sara.post("/api/class-board/notices").send({ title: "Test on Friday", classIds: ["bca2a"] }).expect(422);
  });

  it("refuses dates in the past, too far ahead, or that do not exist", async () => {
    const { sara } = await college();
    clock(mon(8, 0));
    await homework(sara, { dueDate: "2026-09-20" }).expect(422);
    await homework(sara, { dueDate: "2027-02-01" }).expect(422);
    await homework(sara, { dueDate: "2026-09-31" }).expect(422);
    await homework(sara, { title: "  " }).expect(422);
    await homework(sara, {}).expect(201);
  });

  it("a teacher changes and removes only their own; someone else's is not found", async () => {
    const { sara, rohan } = await college();
    clock(mon(8, 0));
    const hw = (await homework(sara, {}).expect(201)).body;
    const n = (await sara.post("/api/class-board/notices").send({ title: "Bring your lab record", classIds: ["bca1a"] }).expect(201)).body;
    await rohan.patch(`/api/class-board/homework/${hw.id}`).send({ title: "Mine now" }).expect(404);
    await rohan.delete(`/api/class-board/homework/${hw.id}`).expect(404);
    await rohan.patch(`/api/class-board/notices/${n.id}`).send({ title: "Mine now" }).expect(404);
    await rohan.delete(`/api/class-board/notices/${n.id}`).expect(404);
    expect((await rohan.get("/api/class-board/mine").expect(200)).body).toMatchObject({ homework: [], notices: [] });
    const changed = (await sara.patch(`/api/class-board/homework/${hw.id}`).send({ title: "Read chapters 3 and 4" }).expect(200)).body;
    expect(changed).toMatchObject({ title: "Read chapters 3 and 4", dueDate: MONDAY, dueAt: "12:30", className: "BCA 1st sem · A" });
    await sara.delete(`/api/class-board/homework/${hw.id}`).expect(204);
    await sara.delete(`/api/class-board/notices/${n.id}`).expect(204);
    const lines = await prisma.auditLog.findMany({ where: { action: { startsWith: "homework." } }, orderBy: { createdAt: "asc" } });
    // Two writes can share a millisecond, so the order of createdAt is not reliable: check each happened once.
    expect(lines.map((l) => l.action).sort()).toEqual(["homework.create", "homework.delete", "homework.update"]);
  });

  it("is closed to accounts without homework.post, and to nobody signed in", async () => {
    const { office } = await college();
    await office.get("/api/class-board/classes").expect(403);
    await request(app).get("/api/class-board/classes").expect(401);
    await request(app).post("/api/notice-board").send({ title: "x", everyone: true }).expect(401);
    await request(app).get("/api/student/home").expect(401);
  });

  it("stops an account after 60 posts in an hour", async () => {
    const { sara } = await college();
    clock(mon(8, 0));
    const me = await prisma.user.findUniqueOrThrow({ where: { username: "sara" } });
    for (let i = 0; i < 60; i++) checkPostLimit(me.id);
    const r = await homework(sara, {}).expect(429);
    expect(r.body.error.code).toBe("too_many_posts");
    expect(await prisma.homework.count()).toBe(0);
  });
});

describe("when homework is due", () => {
  it("is due at the end of that subject's last class that day, else the class's last class, else the day's end", async () => {
    const { sara, rohan } = await college();
    clock(mon(8, 0));
    expect((await homework(sara, {}).expect(201)).body.dueAt).toBe("12:30");
    expect((await homework(rohan, { subjectId: "m" }).expect(201)).body.dueAt).toBe("10:45");
    // Rohan has no Maths with 1 A on Tuesday: the class's last period that day.
    expect((await homework(rohan, { subjectId: "m", dueDate: TUESDAY }).expect(201)).body.dueAt).toBe("09:50");
    // No class at all on Wednesday.
    expect((await homework(rohan, { subjectId: "m", dueDate: WEDNESDAY }).expect(201)).body.dueAt).toBe("23:59");
  });

  it("rolls on with the day: coming up until the class is over, then a one-line past entry; gone after 30 days", async () => {
    const { sara, rohan, asha } = await college();
    clock(mon(8, 0));
    await homework(sara, { title: "C: read chapter 3" }).expect(201);
    await homework(rohan, { subjectId: "m", title: "Maths: exercise 2" }).expect(201);
    await homework(rohan, { subjectId: "c", title: "C: practice loops", dueDate: TUESDAY }).expect(201);
    const old = await prisma.homework.create({
      data: { sectionId: asha.sectionId, subjectId: "c", subjectName: "Programming in C", title: "Long ago", dueDate: "2026-08-01", teacherName: "Ms. Sara" },
    });
    const as = await signIn(asha.id);

    clock(mon(9, 30));
    let h = (await as("/api/student/home").expect(200)).body.homework;
    expect(h.open.map((x: { title: string }) => x.title)).toEqual(["Maths: exercise 2", "C: read chapter 3", "C: practice loops"]);
    expect(h.past).toEqual([]);

    clock(mon(11, 0));
    h = (await as("/api/student/home").expect(200)).body.homework;
    expect(h.open.map((x: { title: string }) => x.title)).toEqual(["C: read chapter 3", "C: practice loops"]);
    expect(h.past.map((x: { title: string }) => x.title)).toEqual(["Maths: exercise 2"]);

    clock(mon(18, 0));
    h = (await as("/api/student/home").expect(200)).body.homework;
    expect(h.open.map((x: { title: string }) => x.title)).toEqual(["C: practice loops"]);
    expect(h.past.map((x: { title: string }) => x.title)).not.toContain(old.title);
  });
});

describe("the notice board", () => {
  it("shows a student what is for everyone, their stream and their class, and nothing else", async () => {
    const { office, sara, rohan, asha, chand, a, b, stream } = await college();
    clock(mon(8, 0));
    await office.post("/api/notice-board").send({ title: "College closed on Friday", everyone: true }).expect(201);
    await office.post("/api/notice-board").send({ title: "BCA seminar", streamIds: [stream.id] }).expect(201);
    await office.post("/api/notice-board").send({ title: "1 A: fees", classIds: [a.id] }).expect(201);
    await office.post("/api/notice-board").send({ title: "2 A: lab change", classIds: [b.id] }).expect(201);
    await sara.post("/api/class-board/notices").send({ title: "C test on Monday", body: "Chapters 1 to 3", classIds: ["bca1a"] }).expect(201);
    await rohan.post("/api/class-board/notices").send({ title: "Maths class moved", classIds: ["bca2a"], until: TUESDAY }).expect(201);
    await prisma.announcement.create({ data: { title: "Old news", body: "", until: "2026-09-20", everyone: true, authorName: "Office" } });

    const titles = async (studentId: string) => (await (await signIn(studentId))("/api/student/home").expect(200)).body.notices.map((n: { title: string }) => n.title);
    expect((await titles(asha.id)).sort()).toEqual(["1 A: fees", "BCA seminar", "C test on Monday", "College closed on Friday"]);
    expect((await titles(chand.id)).sort()).toEqual(["2 A: lab change", "BCA seminar", "College closed on Friday", "Maths class moved"]);

    // After its last day a notice leaves the board.
    clock(new Date(2026, 8, 23, 8, 0));
    expect(await titles(chand.id)).not.toContain("Maths class moved");
  });

  it("the office checks who a notice is for, and the last day", async () => {
    const { office } = await college();
    clock(mon(8, 0));
    await office.post("/api/notice-board").send({ title: "Nobody" }).expect(422);
    await office.post("/api/notice-board").send({ title: "Ghost", classIds: ["no-such-class"] }).expect(422);
    await office.post("/api/notice-board").send({ title: "Ghost", streamIds: ["no-such-stream"] }).expect(422);
    await office.post("/api/notice-board").send({ title: "Late", everyone: true, until: "2026-09-20" }).expect(422);
    await office.post("/api/notice-board").send({ title: "", everyone: true }).expect(422);
    await office.post("/api/notice-board").send({ title: "x".repeat(141), everyone: true }).expect(422);
    const t = (await office.get("/api/notice-board/targets").expect(200)).body;
    expect(t.classes.map((c: { name: string }) => c.name)).toEqual(["BCA 1st sem · A", "BCA 3rd sem · A"]);
  });

  it("the office removes any notice but changes only its own kind", async () => {
    const { office, sara } = await college();
    clock(mon(8, 0));
    const mine = (await office.post("/api/notice-board").send({ title: "Exam form", everyone: true }).expect(201)).body;
    const theirs = (await sara.post("/api/class-board/notices").send({ title: "Lab record", classIds: ["bca1a"] }).expect(201)).body;
    await office.patch(`/api/notice-board/${mine.id}`).send({ title: "Exam form: last date Friday" }).expect(200);
    await office.patch(`/api/notice-board/${theirs.id}`).send({ title: "Changed by the office" }).expect(422);
    const list = (await office.get("/api/notice-board").expect(200)).body.notices;
    expect(list.map((n: { title: string }) => n.title)).toEqual(["Lab record", "Exam form: last date Friday"]);
    await office.delete(`/api/notice-board/${theirs.id}`).expect(204);
    expect(await prisma.announcement.count()).toBe(1);
  });

  it("is closed to teachers", async () => {
    const { sara } = await college();
    await sara.post("/api/notice-board").send({ title: "Everyone!", everyone: true }).expect(403);
    await sara.get("/api/notice-board").expect(403);
  });
});

describe("the student's own area", () => {
  it("a student's sign-in reaches only the student area, and staff cannot use it", async () => {
    const { asha, sara } = await college();
    const as = await signIn(asha.id);
    await as("/api/class-board/classes").expect(403);
    await as("/api/notice-board").expect(403);
    await as("/api/students").expect(403);
    await as("/api/timetables").expect(403);
    await sara.get("/api/student/home").expect(403);
    const dev = await authed(app);
    await dev.get("/api/student/home").expect(403);
  });

  it("the first page holds the day, the week, own marks and counts, with nobody else's name", async () => {
    const { asha, bina, a } = await college();
    const sheet = (period: number, subjectName: string, teacherName: string, date = MONDAY) =>
      prisma.classAttendance.create({
        data: {
          date, period, sectionId: a.id, classId: "bca1a", className: "BCA 1st sem · A", subjectName, teacherKey: "ms-sara", teacherName,
          startsAt: ["", "09:00", "09:55", "11:40"][period], endsAt: ["", "09:50", "10:45", "12:30"][period],
        },
      });
    const mark = (sheetId: string, studentId: string, present: boolean) =>
      prisma.studentAttendance.create({ data: { sheetId, studentId, present, markedAt: present ? mon(9, 3) : null, how: present ? "SCAN" : null } });
    const last = await sheet(1, "Programming in C", "Ms. Sara", "2026-09-14");
    await mark(last.id, asha.id, false);
    const p1 = await sheet(1, "Programming in C", "Ms. Sara");
    await mark(p1.id, asha.id, true);
    await mark(p1.id, bina.id, false);
    const p2 = await sheet(2, "Mathematics", "Mr. Rohan");
    await mark(p2.id, asha.id, false);
    const rohan = await prisma.teacher.findUniqueOrThrow({ where: { employeeCode: "ROHAN" } });
    const meena = await prisma.teacher.findUniqueOrThrow({ where: { employeeCode: "MEENA" } });
    await prisma.coverAssignment.create({
      data: { date: MONDAY, period: 2, sectionId: "bca1a", absentKey: "mr-rohan", absentTeacherId: rohan.id, absentName: "Mr. Rohan", coverKey: "ms-meena", coverTeacherId: meena.id, coverName: "Ms. Meena" },
    });

    const as = await signIn(asha.id);
    clock(mon(10, 0));
    resetLogForTests();
    const home = (await as("/api/student/home").expect(200)).body;
    expect(home.me).toEqual({ name: "Asha Kumari", rollNo: "26BCA001", className: "BCA 1st sem · A", stream: "BCA", year: 1, letter: "A", phone: "9876500001", email: null, fatherName: null, hasPhoto: false,
      fields: [{ label: "Phone", value: "98765 00001" }] });
    expect(home.todayClasses.map((c: any) => [c.period, c.subjectName, c.cover, c.mark, c.markedAt])).toEqual([
      [1, "Programming in C", null, "present", "09:03"],
      // Period 2 is still on: not counted against her yet.
      [2, "Mathematics", "Ms. Meena", "open", null],
      [3, "Programming in C", null, null, null],
    ]);
    expect(home.attendance).toEqual({
      present: 1, total: 2, bySubject: [{ subject: "Programming in C", present: 1, total: 2 }],
      // Last week's absence sits in its own week, newest first.
      weeks: [{ from: MONDAY, to: "2026-09-27", present: 1, total: 1 }, { from: "2026-09-14", to: "2026-09-20", present: 0, total: 1 }],
      months: [{ from: "2026-09-01", to: "2026-09-30", present: 1, total: 2 }],
    });
    expect(home.week.find((d: any) => d.day === "Tuesday").periods.map((p: any) => p.teacherName)).toEqual(["Mr. Rohan"]);
    expect(home.grid.lunchAfter).toBe(2);
    const text = JSON.stringify(home);
    expect(text).not.toContain("Bina");
    expect(text).not.toContain(bina.rollNo);
    expect(text).not.toContain("9876500002");
    expect(text).not.toContain("9876500003");
    // The reply stays out of the system log.
    expect(JSON.stringify(recent())).not.toContain("26BCA001");
    expect(JSON.stringify(recent())).not.toContain("Asha");

    // While period 2's register is still being taken, the list says so instead of Absent.
    const during = (await as("/api/student/attendance?limit=2").expect(200)).body.rows;
    expect(during.map((r: any) => [r.period, r.present, r.open])).toEqual([[2, false, true], [1, true, false]]);

    clock(mon(11, 0));
    const after = (await as("/api/student/home").expect(200)).body;
    expect(after.todayClasses[1].mark).toBe("absent");
    expect(after.attendance).toMatchObject({ present: 1, total: 3 });
    const rows = (await as("/api/student/attendance?limit=2").expect(200)).body.rows;
    expect(rows.map((r: any) => [r.date, r.period, r.present, r.open])).toEqual([[MONDAY, 2, false, false], [MONDAY, 1, true, false]]);
    const more = (await as(`/api/student/attendance?limit=2&before=${encodeURIComponent(rows[1].cursor)}`).expect(200)).body.rows;
    expect(more.map((r: any) => r.date)).toEqual(["2026-09-14"]);
  });

  it("opens study material shared with the student's own class only", async () => {
    const { asha, chand } = await college();
    const sara = await prisma.user.findUniqueOrThrow({ where: { username: "sara" } });
    const one = await receiveUpload(sara.id, "pointers.pdf", Buffer.from("%PDF-1.4 pointers"));
    const two = await receiveUpload(sara.id, "arrays.pdf", Buffer.from("%PDF-1.4 arrays"));
    const mine = await shareMaterial(sara.id, { title: "Pointers", classIds: ["bca1a"], files: [{ uploadId: one.id, caption: "Read first" }, { uploadId: two.id }] });
    const as = await signIn(asha.id);
    const home = (await as("/api/student/home").expect(200)).body;
    expect(home.material).toEqual([{ subject: "Programming in C", items: [expect.objectContaining({ id: mine.id, title: "Pointers", teacherName: "Sara" })] }]);
    expect(home.material[0].items[0].files.map((f: any) => [f.name, f.caption])).toEqual([["pointers.pdf", "Read first"], ["arrays.pdf", ""]]);
    const f = await as(`/api/student/material/${mine.id}/file`).expect(200);
    expect(f.headers["content-security-policy"]).toBe("sandbox");
    expect(f.headers["cache-control"]).toBe("private, no-store");
    const second = await as(`/api/student/material/${mine.id}/files/${two.id}?inline=1`).expect(200);
    expect(second.headers["content-disposition"]).toBe("inline; filename*=UTF-8''arrays.pdf");
    expect(second.headers["x-content-type-options"]).toBe("nosniff");
    expect(second.headers["content-security-policy"]).toBe("sandbox");
    expect(second.headers["cache-control"]).toBe("private, no-store");
    const cs = await signIn(chand.id);
    await cs(`/api/student/material/${mine.id}/file`).expect(404);
    await cs(`/api/student/material/${mine.id}/files/${two.id}`).expect(404);
    expect((await cs("/api/student/home").expect(200)).body.material).toEqual([]);
    // A file that is not on this material is not found through it.
    const loose = await receiveUpload(sara.id, "loose.pdf", Buffer.from("%PDF-1.4 loose"));
    await as(`/api/student/material/${mine.id}/files/${loose.id}`).expect(404);
  });

  it("refuses a student who has left", async () => {
    const { asha } = await college();
    const as = await signIn(asha.id);
    await prisma.student.update({ where: { id: asha.id }, data: { status: "LEFT" } });
    await as("/api/student/home").expect(403);
  });

  it("view as shows the same first page for a short while", async () => {
    const { asha } = await college();
    const dev = await authed(app);
    const v = (await dev.post(`/api/student-accounts/${asha.id}/view-as`).expect(200)).body;
    const home = await request(app).get("/api/student/home").set("Authorization", `Bearer ${v.token}`).expect(200);
    expect(home.body.me.rollNo).toBe("26BCA001");
  });
});

describe("the student's own profile, photo and card", () => {
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

  it("home carries the student's own phone, father's name and whether there is a photo, and nobody else's", async () => {
    const { asha, bina } = await college();
    const mine = await signIn(asha.id);
    const home = (await mine("/api/student/home").expect(200)).body;
    expect(home.me).toMatchObject({ phone: asha.phone, fatherName: null, hasPhoto: false });
    expect(home.requests).toBe(0);
    expect(JSON.stringify(home)).not.toContain(bina.phone!);
  });

  it("serves only the student's own photo, with no-store and nosniff, and 404 when there is none", async () => {
    const { asha, bina } = await college();
    const dev = await prisma.user.findUniqueOrThrow({ where: { username: "dev" } });
    const { setPhoto } = await import("../src/services/studentPhotos.js");
    const mine = await signIn(asha.id);
    await mine("/api/student/photo").expect(404);
    await setPhoto(dev.id, asha.id, JPEG);
    await setPhoto(dev.id, bina.id, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9, 9]));
    const r = await mine("/api/student/photo").expect(200);
    expect(r.headers["content-type"]).toBe("image/jpeg");
    expect(r.headers["cache-control"]).toContain("no-store");
    expect(r.headers["x-content-type-options"]).toBe("nosniff");
    expect(Buffer.from(r.body).equals(JPEG)).toBe(true);
    expect((await mine("/api/student/home").expect(200)).body.me.hasPhoto).toBe(true);
  });

  it("gives the student their own card code, and refuses it while viewing as the student", async () => {
    const { asha } = await college();
    const mine = await signIn(asha.id);
    const { passesOf } = await import("../src/services/studentPass.js");
    const [pass] = await passesOf([asha.id]);
    expect((await mine("/api/student/card").expect(200)).body).toEqual({ code: pass.code });
    const dev = await authed(app);
    const v = (await dev.post(`/api/student-accounts/${asha.id}/view-as`).expect(200)).body;
    const refused = await request(app).get("/api/student/card").set("Authorization", `Bearer ${v.token}`).expect(403);
    expect(JSON.stringify(refused.body)).not.toContain(pass.code);
  });

  it("a teacher or the office cannot use the student photo and card routes", async () => {
    const { sara, office } = await college();
    for (const who of [sara, office]) {
      await who.get("/api/student/photo").expect(403);
      await who.get("/api/student/card").expect(403);
    }
  });
});

describe("the read cache in the student area", () => {
  const sheetFor = (sectionId: string, period: number) =>
    prisma.classAttendance.create({
      data: {
        date: MONDAY, period, sectionId, classId: "bca1a", className: "BCA 1st sem · A", subjectName: "Programming in C", teacherKey: "ms-sara", teacherName: "Ms. Sara",
        startsAt: "09:00", endsAt: "09:50",
      },
    });

  it("never gives one student another's page, and a new mark or homework shows on the next look", async () => {
    const { asha, bina, a, sara } = await college();
    const sheet = await sheetFor(a.id, 1);
    await prisma.studentAttendance.create({ data: { sheetId: sheet.id, studentId: asha.id, present: true, markedAt: mon(9, 3), how: "SCAN" } });
    const binaMark = await prisma.studentAttendance.create({ data: { sheetId: sheet.id, studentId: bina.id, present: false } });
    const as = await signIn(asha.id);
    const bs = await signIn(bina.id);
    clock(mon(10, 0));

    for (let i = 0; i < 2; i++) { // the second round is answered from the cache
      const ah = (await as("/api/student/home").expect(200)).body;
      const bh = (await bs("/api/student/home").expect(200)).body;
      expect([ah.me.name, ah.todayClasses[0].mark, ah.attendance.present]).toEqual(["Asha Kumari", "present", 1]);
      expect([bh.me.name, bh.todayClasses[0].mark, bh.attendance.present]).toEqual(["Bina Das", "absent", 0]);
      expect(JSON.stringify(ah)).not.toContain("Bina");
      expect(JSON.stringify(bh)).not.toContain("Asha");
      const ar = (await as("/api/student/attendance?limit=5").expect(200)).body.rows;
      const br = (await bs("/api/student/attendance?limit=5").expect(200)).body.rows;
      expect([ar[0].present, br[0].present]).toEqual([true, false]);
    }
    expect(_store.entries().some((e) => e.key.startsWith(`portal:marks:${asha.id}`))).toBe(true);

    // The teacher corrects Bina's mark: her next look shows it, not the kept one.
    await prisma.studentAttendance.update({ where: { id: binaMark.id }, data: { present: true, markedAt: mon(9, 5), how: "BY_HAND" } });
    expect((await bs("/api/student/home").expect(200)).body.todayClasses[0].mark).toBe("present");
    expect((await bs("/api/student/attendance?limit=5").expect(200)).body.rows[0].present).toBe(true);

    // New homework shows at once for the whole class.
    await homework(sara, { title: "Fresh homework", dueDate: TUESDAY }).expect(201);
    for (const who of [as, bs]) {
      expect((await who("/api/student/home").expect(200)).body.homework.open.map((x: { title: string }) => x.title)).toContain("Fresh homework");
    }
  });

  it("a student who has left is refused at once, though their sign-in row was kept", async () => {
    const { asha } = await college();
    const as = await signIn(asha.id);
    clock(mon(10, 0));
    await as("/api/student/home").expect(200);
    await as("/api/student/home").expect(200);
    expect(_store.has(`student:who:${(await prisma.studentAccount.findFirstOrThrow({ where: { studentId: asha.id } })).userId}`)).toBe(true);
    await prisma.student.update({ where: { id: asha.id }, data: { status: "LEFT" } });
    await as("/api/student/home").expect(403);
    await as("/api/student/attendance").expect(403);
  });

  it("keeps no later pages and no long typed filters, only the student's own first page", async () => {
    const { asha, a } = await college();
    const sheet = await sheetFor(a.id, 1);
    await prisma.studentAttendance.create({ data: { sheetId: sheet.id, studentId: asha.id, present: true, markedAt: mon(9, 3), how: "SCAN" } });
    const as = await signIn(asha.id);
    clock(mon(10, 0));
    clearCache();
    const rows = (await as("/api/student/attendance?limit=1").expect(200)).body.rows;
    await as(`/api/student/attendance?limit=1&before=${encodeURIComponent(rows[0].cursor)}`).expect(200);
    await as(`/api/student/attendance?subject=${"x".repeat(81)}`).expect(200);
    const keys = _store.entries().map((e) => e.key).filter((k) => k.startsWith("portal:registers:"));
    expect(keys).toEqual([`portal:registers:${asha.id}:${MONDAY}:1:`]);
  });
});

describe("the fields the office puts on the student's card", () => {
  const field = async (dev: Client, body: Record<string, unknown>) => (await dev.post("/api/student-fields").send(body).expect(201)).body;
  const builtIn = async (key: string) => prisma.studentField.findFirstOrThrow({ where: { builtIn: key } });

  it("a field put on the card shows on the student's own first page, in the settings' order, and nobody else's answer", async () => {
    const { asha, bina } = await college();
    const dev = await authed(app);
    const hostel = await field(dev, { label: "Hostel", kind: "TEXT", onCard: true });
    expect(hostel.onCard).toBe(true);
    await dev.patch(`/api/students/${asha.id}`).send({ fields: { [hostel.id]: "Block B" } }).expect(200);
    await dev.patch(`/api/students/${bina.id}`).send({ fields: { [hostel.id]: "Block Z" } }).expect(200);
    const home = (await (await signIn(asha.id))("/api/student/home").expect(200)).body;
    expect(home.me.fields).toEqual([
      { label: "Phone", value: "98765 00001" },
      { label: "Hostel", value: "Block B" },
    ]);
    expect(JSON.stringify(home)).not.toContain("Block Z");
  });

  it("a field left off the card, an archived one, and an empty answer are not sent at all", async () => {
    const { asha } = await college();
    const dev = await authed(app);
    const shoe = await field(dev, { label: "Shoe size", kind: "NUMBER" });
    const bus = await field(dev, { label: "Bus route", kind: "TEXT", onCard: true });
    await field(dev, { label: "Locker", kind: "TEXT", onCard: true });
    await dev.patch(`/api/students/${asha.id}`).send({ fields: { [shoe.id]: 9, [bus.id]: "Route 7" } }).expect(200);
    await dev.post(`/api/student-fields/${bus.id}/archive`).expect(200);
    const home = (await (await signIn(asha.id))("/api/student/home").expect(200)).body;
    const labels = home.me.fields.map((f: { label: string }) => f.label);
    expect(labels).not.toContain("Shoe size");
    expect(labels).not.toContain("Bus route");
    expect(labels).not.toContain("Locker");
    expect(JSON.stringify(home)).not.toContain("Route 7");
  });

  it("a built-in detail can be put on or taken off the card", async () => {
    const { asha } = await college();
    const dev = await authed(app);
    const blood = await builtIn("bloodGroup");
    const phone = await builtIn("phone");
    await dev.patch(`/api/students/${asha.id}`).send({ fields: { [blood.id]: "B+" } }).expect(200);
    await dev.patch(`/api/student-fields/${blood.id}`).send({ onCard: true, version: blood.version }).expect(200);
    await dev.patch(`/api/student-fields/${phone.id}`).send({ onCard: false, version: phone.version }).expect(200);
    const home = (await (await signIn(asha.id))("/api/student/home").expect(200)).body;
    expect(home.me.fields).toEqual([{ label: blood.label, value: "B+" }]);
  });

  it("refuses to put the date of birth on the card (a new phone asks for it), and never sends it", async () => {
    const { asha } = await college();
    const dev = await authed(app);
    const dob = await builtIn("dateOfBirth");
    const res = await dev.patch(`/api/student-fields/${dob.id}`).send({ onCard: true, version: dob.version }).expect(422);
    expect(res.body.error.message).toMatch(/date of birth/i);
    const get = await signIn(asha.id); // before the date of birth is kept, so the card sign-in does not ask for it
    await prisma.studentField.update({ where: { id: dob.id }, data: { onCard: true } }); // even if it were set behind the screens
    await prisma.student.update({ where: { id: asha.id }, data: { dateOfBirth: new Date(Date.UTC(2006, 4, 17)) } });
    const home = (await get("/api/student/home").expect(200)).body;
    expect(JSON.stringify(home.me)).not.toMatch(/2006|17\/05|17-05/);
  });

  it("a private field on the card shows to the student, but not to staff viewing as them without contact details", async () => {
    const { asha } = await college();
    const dev = await authed(app);
    const aadhaar = await field(dev, { label: "Aadhaar", kind: "TEXT", onCard: true, private: true });
    await dev.patch(`/api/students/${asha.id}`).send({ fields: { [aadhaar.id]: "1234 5678 9012" } }).expect(200);
    expect(JSON.stringify((await (await signIn(asha.id))("/api/student/home").expect(200)).body)).toContain("1234 5678 9012");

    await dev.post("/api/roles").send({ key: "cardmaker", name: "Card maker", permissions: ["students.read", "students.accounts"] }).expect(201);
    const role = await prisma.role.findUniqueOrThrow({ where: { key: "cardmaker" } });
    await dev.post("/api/users").send({ username: "cards", name: "Cards", password: "cards12345!", roleId: role.id }).expect(201);
    await prisma.user.update({ where: { username: "cards" }, data: { mustChangePassword: false } });
    const cards = await authed(app, "cards", "cards12345!");
    const v = (await cards.post(`/api/student-accounts/${asha.id}/view-as`).expect(200)).body;
    const seen = (await request(app).get("/api/student/home").set("Authorization", `Bearer ${v.token}`).expect(200)).body;
    expect(JSON.stringify(seen)).not.toContain("1234 5678 9012");
    expect(seen.me.fields.map((f: { label: string }) => f.label)).not.toContain("Aadhaar");
    // The phone is a contact detail too: without contact details it is not shown while viewing as.
    expect(JSON.stringify(seen)).not.toContain(asha.phone!);
  });
});
