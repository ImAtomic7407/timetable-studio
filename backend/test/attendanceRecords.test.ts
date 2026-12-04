import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { resetDomain, authed, prisma } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { account, mon, publishSmallWeek, MONDAY } from "./weekFixture.js";
import { hashPassword } from "../src/auth/password.js";
import { syncCatalog } from "../src/services/classCatalog.js";
import { openSheet, resetScanLimits, setMark } from "../src/services/classAttendance.js";
import { teacherRange, week as recordsWeek } from "../src/services/attendanceRecords.js";
import { recent, resetLogForTests } from "../src/log/logger.js";

const app = createApp();
beforeEach(async () => {
  resetScanLimits();
  await resetDomain();
});
afterEach(() => vi.useRealTimers());

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const TUESDAY = "2026-09-22";

async function person(name: string, roleKey: string, code?: string) {
  const u = await account(name, roleKey, code);
  await prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(`${name}12345`) } });
  return u;
}

/**
 * The small week with Asha and Bina in BCA 1 A. Sara takes period 1 on Monday
 * and marks Asha present; Sara came in on time, Rohan was never marked.
 */
async function week() {
  await publishSmallWeek();
  await syncCatalog();
  const a = await prisma.section.findFirstOrThrow({ where: { yearNumber: 1, label: "A", stream: { code: "BCA" } } });
  const student = async (serial: number, name: string) => {
    const s = await prisma.student.create({
      data: { rollNo: `26BCA${String(serial).padStart(3, "0")}`, admissionYear: 2026, serial, name, sectionId: a.id, fatherName: "Ramesh Prasad", phone: `98765${String(serial).padStart(5, "0")}` },
    });
    await prisma.studentPlacement.create({ data: { studentId: s.id, sectionId: a.id, fromDay: day("2026-09-01") } });
    return s;
  };
  const asha = await student(1, "Asha Kumari");
  const bina = await student(2, "Bina Das");
  const sara = await person("sara", "teacher", "SARA");
  const saraTeacher = await prisma.teacherKey.findUniqueOrThrow({ where: { key: "ms-sara" } });
  await prisma.attendanceMark.create({
    data: { date: MONDAY, teacherKey: "ms-sara", teacherId: saraTeacher.teacherId, teacherName: "Ms. Sara", status: "ON_TIME", arrivedAt: mon(8, 40), method: "SCAN" },
  });
  const sheet = await openSheet(sara.id, { date: MONDAY, period: 1, classId: "bca1a" }, mon(9, 2));
  await setMark(sara.id, sheet.id, asha.id, true, mon(9, 10));
  const rekha = await person("rekha", "registrar");
  return { a, asha, bina, sara, sheet, rekha };
}

describe("attendance records for the office", () => {
  it("lists class registers with counts, and one register by roll no. without contacts", async () => {
    const { a, sheet } = await week();
    const api = await authed(app, "rekha", "rekha12345");
    const list = await api.get(`/api/attendance-records/registers?from=${MONDAY}&to=${MONDAY}`);
    expect(list.status).toBe(200);
    expect(list.body.items).toEqual([expect.objectContaining({ id: sheet.id, className: "BCA 1st sem · A", subjectName: "Programming in C", teacherName: "Ms. Sara", present: 1, total: 2 })]);
    expect(list.body.classes).toEqual([expect.objectContaining({ sectionId: a.id, streamCode: "BCA", className: "BCA 1st sem · A" })]);
    expect((await api.get(`/api/attendance-records/registers?from=${MONDAY}&to=${MONDAY}&section=other`)).body.items).toEqual([]);

    const one = await api.get(`/api/attendance-records/registers/${sheet.id}`);
    expect(one.body).toMatchObject({ present: 1, total: 2 });
    expect(one.body.students).toEqual([
      { rollNo: "26BCA001", name: "Asha Kumari", present: true, how: "by_hand", markedAt: expect.any(String) },
      { rollNo: "26BCA002", name: "Bina Das", present: false, how: null, markedAt: null },
    ]);
    const text = JSON.stringify(one.body);
    expect(text).not.toContain("98765");
    expect(text).not.toContain("Ramesh");
    expect(text).not.toContain("hasPhoto");
  });

  it("works out each student's attendance in a class, overall and per subject", async () => {
    const { a, asha, bina } = await week();
    const api = await authed(app, "rekha", "rekha12345");
    const res = await api.get(`/api/attendance-records/students?section=${a.id}&from=2026-09-01&to=${MONDAY}`);
    expect(res.status).toBe(200);
    expect(res.body.subjects).toEqual(["Programming in C"]);
    const row = (s: { id: string; rollNo: string; name: string }, attended: number) => ({
      studentId: s.id, rollNo: s.rollNo, name: s.name, sectionId: a.id, className: "BCA 1st sem · A",
      status: "ACTIVE", attended, held: 1, bySubject: [{ subject: 0, attended, held: 1 }],
    });
    expect(res.body.students).toEqual([row(asha, 1), row(bina, 0)]);
    expect(res.body).toMatchObject({ sectionId: a.id, stream: null });
    const text = JSON.stringify(res.body);
    expect(text).not.toContain("98765");
    expect(text).not.toContain("Ramesh");
  });

  it("keeps every current student of the class on the list, says who has left, and sorts roll numbers as numbers", async () => {
    const { a, asha, bina } = await week();
    // Joined after the only register: on the list with nothing held, not missing.
    const late = await prisma.student.create({ data: { rollNo: "26BCA1000", admissionYear: 2026, serial: 1000, name: "Chandan Roy", sectionId: a.id } });
    await prisma.student.update({ where: { id: bina.id }, data: { status: "LEFT", statusOn: day("2026-09-22") } });
    const api = await authed(app, "rekha", "rekha12345");
    const res = await api.get(`/api/attendance-records/students?section=${a.id}&from=2026-09-01&to=${MONDAY}`);
    expect(res.body.students.map((s: { rollNo: string; status: string; held: number }) => [s.rollNo, s.status, s.held])).toEqual([
      [asha.rollNo, "ACTIVE", 1], [bina.rollNo, "LEFT", 1], [late.rollNo, "ACTIVE", 0],
    ]);
    // A class with no registers at all in the range stays empty (nothing to report).
    const none = await api.get(`/api/attendance-records/students?section=${a.id}&from=2026-09-01&to=2026-09-05`);
    expect(none.body.students).toEqual([]);
  });

  it("works out the same for a whole stream or the whole college, and leaves out other streams", async () => {
    const { asha, bina } = await week();
    const api = await authed(app, "rekha", "rekha12345");
    for (const url of [`/api/attendance-records/students?stream=BCA&from=2026-09-01&to=${MONDAY}`, `/api/attendance-records/students?from=2026-09-01&to=${MONDAY}`]) {
      const res = await api.get(url);
      expect(res.status).toBe(200);
      expect(res.body.students.map((s: any) => [s.studentId, s.attended, s.held])).toEqual([[asha.id, 1, 1], [bina.id, 0, 1]]);
    }
    expect((await api.get(`/api/attendance-records/students?stream=BCA&from=2026-09-01&to=${MONDAY}`)).body).toMatchObject({ sectionId: null, stream: "BCA" });
    // Another stream with no registers in these days: nobody listed.
    const other = await prisma.stream.findFirst({ where: { code: { not: "BCA" } } });
    if (other) expect((await api.get(`/api/attendance-records/students?stream=${other.code}&from=2026-09-01&to=${MONDAY}`)).body.students).toEqual([]);
  });

  it("sums up one student's attendance by subject, week and month, and keeps out other students", async () => {
    const { asha, bina } = await week();
    const api = await authed(app, "rekha", "rekha12345");
    const res = await api.get(`/api/attendance-records/students/${asha.id}?from=2026-09-01&to=${MONDAY}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      from: "2026-09-01", to: MONDAY, attended: 1, held: 1,
      bySubject: [{ subject: "Programming in C", attended: 1, held: 1 }],
      weeks: [{ from: MONDAY, to: "2026-09-27", present: 1, total: 1 }],
      months: [{ from: "2026-09-01", to: "2026-09-30", present: 1, total: 1 }],
    });
    expect((await api.get(`/api/attendance-records/students/${bina.id}?from=2026-09-01&to=${MONDAY}`)).body).toMatchObject({ attended: 0, held: 1 });
    expect(JSON.stringify(res.body)).not.toContain("Bina");
  });

  it("shows teachers' days: marked, not marked, and only on days they had classes", async () => {
    await week();
    // Wednesday: Monday and Tuesday are past; Meena has no class, so she is not listed.
    const r = await teacherRange(MONDAY, "2026-09-26", new Date(2026, 8, 23, 10, 0));
    expect(r.lines.map((l) => [l.date, l.key, l.status])).toEqual([
      [TUESDAY, "mr-rohan", "not_in"],
      [MONDAY, "mr-rohan", "not_in"],
      [MONDAY, "ms-sara", "on_time"],
    ]);
    expect(r.teachers.find((t) => t.key === "ms-sara")).toMatchObject({ days: 1, on_time: 1, not_in: 0 });
    expect(r.teachers.find((t) => t.key === "mr-rohan")).toMatchObject({ days: 2, not_in: 2 });
  });

  it("counts approved leave as leave, not as missing", async () => {
    await week();
    const rohan = await prisma.teacherKey.findUniqueOrThrow({ where: { key: "mr-rohan" } });
    await prisma.leaveRequest.create({ data: { teacherKey: "mr-rohan", teacherId: rohan.teacherId, teacherName: "Mr. Rohan", fromDate: TUESDAY, toDate: TUESDAY, part: "FULL", status: "APPROVED", reason: "" } });
    const r = await teacherRange(TUESDAY, TUESDAY, new Date(2026, 8, 23, 10, 0));
    expect(r.lines.map((l) => [l.key, l.status])).toEqual([["mr-rohan", "on_leave"]]);
  });

  it("counts a person once when two timetable names point at them, and stops counting after they left", async () => {
    await week();
    const sara = await prisma.teacherKey.findUniqueOrThrow({ where: { key: "ms-sara" } });
    // Rohan's timetable name turned out to be Sara (merged), so his classes are hers.
    await prisma.teacherKey.update({ where: { key: "mr-rohan" }, data: { teacherId: sara.teacherId } });
    let r = await teacherRange(MONDAY, TUESDAY, new Date(2026, 8, 23, 10, 0));
    expect(r.lines.map((l) => [l.date, l.key, l.status])).toEqual([
      [TUESDAY, "ms-sara", "not_in"],
      [MONDAY, "ms-sara", "on_time"],
    ]);
    expect(r.teachers).toHaveLength(1);
    // She left on Tuesday: Tuesday is no longer a day she was expected.
    await prisma.teacher.update({ where: { id: sara.teacherId }, data: { status: "LEFT", leftOn: new Date(TUESDAY) } });
    r = await teacherRange(MONDAY, TUESDAY, new Date(2026, 8, 23, 10, 0));
    expect(r.lines.map((l) => [l.date, l.status])).toEqual([[MONDAY, "on_time"]]);
  });

  it("never hands out a teacher's desk code", async () => {
    await week();
    const api = await authed(app, "rekha", "rekha12345");
    const res = await api.get(`/api/attendance-records/teachers/day?date=${MONDAY}`);
    expect(res.status).toBe(200);
    expect(res.body.teachers.find((t: { key: string }) => t.key === "ms-sara")).toMatchObject({ status: "on_time", periods: 2 });
    expect(res.body.teachers.every((t: object) => !("code" in t))).toBe(true);
  });

  it("gives the timetable's week: register counts by class id, stand-ins and class strength, no students", async () => {
    const { sheet } = await week();
    const rohan = await prisma.teacherKey.findUniqueOrThrow({ where: { key: "mr-rohan" } });
    const sara = await prisma.teacherKey.findUniqueOrThrow({ where: { key: "ms-sara" } });
    await prisma.coverAssignment.create({ data: { date: TUESDAY, period: 2, sectionId: "bca1a", absentKey: "mr-rohan", absentTeacherId: rohan.teacherId, absentName: "Mr. Rohan", coverKey: "ms-sara", coverTeacherId: sara.teacherId, coverName: "Ms. Sara" } });
    await prisma.coverAssignment.create({ data: { date: TUESDAY, period: 3, sectionId: "bca1a", absentKey: "mr-rohan", absentTeacherId: rohan.teacherId, absentName: "Mr. Rohan", coverKey: "ms-sara", coverTeacherId: sara.teacherId, coverName: "Ms. Sara", releasedAt: new Date() } });
    const api = await authed(app, "rekha", "rekha12345");
    const res = await api.get(`/api/attendance-records/week?date=${TUESDAY}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ from: MONDAY, to: "2026-09-26", dates: { Monday: MONDAY, Saturday: "2026-09-26" }, strength: { bca1a: 2 } });
    expect(res.body.registers).toEqual([{ id: sheet.id, classId: "bca1a", date: MONDAY, period: 1, teacherName: "Ms. Sara", present: 1, total: 2 }]);
    // A released stand-in is not shown.
    expect(res.body.covers).toEqual([{ classId: "bca1a", date: TUESDAY, period: 2, coverName: "Ms. Sara", absentName: "Mr. Rohan" }]);
    expect(JSON.stringify(res.body)).not.toContain("Asha");
    // Any day of the week gives the same week; Sunday belongs to the week before.
    expect((await recordsWeek("2026-09-26")).from).toBe(MONDAY);
    expect((await recordsWeek("2026-09-27")).from).toBe(MONDAY);
  });

  it("keeps students' names out of the system log", async () => {
    const { sheet } = await week();
    const api = await authed(app, "rekha", "rekha12345");
    resetLogForTests();
    expect((await api.get(`/api/attendance-records/registers/${sheet.id}`)).status).toBe(200);
    const text = JSON.stringify(recent());
    expect(text).toContain("attendanceRecords");
    expect(text).not.toContain("Asha");
  });
});

describe("refusals", () => {
  it("is closed to anyone not signed in", async () => {
    expect((await request(app).get("/api/attendance-records/registers")).status).toBe(401);
    expect((await request(app).get("/api/attendance-records/teachers/day")).status).toBe(401);
    expect((await request(app).get("/api/attendance-records/week")).status).toBe(401);
    expect((await request(app).get("/api/attendance-records/students")).status).toBe(401);
    expect((await request(app).get("/api/attendance-records/students/x")).status).toBe(401);
  });

  it("is closed to a teacher, even for their own class", async () => {
    const { sheet, asha } = await week();
    const s = await authed(app, "sara", "sara12345");
    for (const url of ["/api/attendance-records/registers", `/api/attendance-records/registers/${sheet.id}`, "/api/attendance-records/teachers/day", "/api/attendance-records/teachers/range", "/api/attendance-records/students?section=x", "/api/attendance-records/students", `/api/attendance-records/students/${asha.id}`, "/api/attendance-records/week"]) {
      expect((await s.get(url)).status).toBe(403);
    }
  });

  it("is closed to a role that may only see the students list", async () => {
    await week();
    const role = await prisma.role.create({ data: { key: "front-desk", name: "Front desk", permissions: { create: [{ permissionKey: "students.read" }] } } });
    const u = await person("desk", "registrar");
    await prisma.user.update({ where: { id: u.id }, data: { roleId: role.id } });
    const api = await authed(app, "desk", "desk12345");
    expect((await api.get("/api/attendance-records/registers")).status).toBe(403);
    expect((await api.get("/api/attendance-records/week")).status).toBe(403);
    expect((await api.get("/api/attendance-records/students")).status).toBe(403);
    expect((await api.get("/api/attendance-records/students/x")).status).toBe(403);
  });

  it("refuses ranges too long, upside down or not dates, and a class that is not there", async () => {
    await week();
    const api = await authed(app, "rekha", "rekha12345");
    expect((await api.get("/api/attendance-records/teachers/range?from=2026-07-01&to=2026-09-30")).status).toBe(422);
    expect((await api.get("/api/attendance-records/registers?from=2026-01-01&to=2026-09-30")).status).toBe(422);
    expect((await api.get(`/api/attendance-records/registers?from=${TUESDAY}&to=${MONDAY}`)).status).toBe(422);
    expect((await api.get("/api/attendance-records/teachers/day?date=yesterday")).status).toBe(422);
    expect((await api.get("/api/attendance-records/week?date=2026-02-30")).status).toBe(422);
    expect((await api.get("/api/attendance-records/students?from=2026-01-01&to=2026-09-30")).status).toBe(422);
    expect((await api.get("/api/attendance-records/students?section=nope")).status).toBe(404);
    expect((await api.get("/api/attendance-records/students?stream=NOPE")).status).toBe(404);
    expect((await api.get("/api/attendance-records/students/nope")).status).toBe(404);
    expect((await api.get("/api/attendance-records/students/nope?from=2026-01-01&to=2026-09-30")).status).toBe(422);
    expect((await api.get("/api/attendance-records/registers/nope")).status).toBe(404);
    expect((await api.get("/api/attendance-records/registers?limit=100000")).status).toBe(200);
  });
});
