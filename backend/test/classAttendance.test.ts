import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { studentCode } from "@core";
import { resetDomain, authed, prisma } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { account, markIn, mon, publishSmallWeek, MONDAY } from "./weekFixture.js";
import { hashPassword } from "../src/auth/password.js";
import { syncCatalog } from "../src/services/classCatalog.js";
import { getSheet, myMeetings, mySheets, openSheet, resetScanLimits, scan, setMark } from "../src/services/classAttendance.js";
import { makePass, renewPass } from "../src/services/studentPass.js";
import { recent, resetLogForTests } from "../src/log/logger.js";

const app = createApp();
beforeEach(async () => {
  resetScanLimits();
  await resetDomain();
});
afterEach(() => vi.useRealTimers());

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
/** Monday + n days, at h:m. */
const later = (days: number, h: number, m: number) => new Date(2026, 8, 21 + days, h, m);
/** The server's clock, for tests that go through the API. */
const clock = (at: Date) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at);
};
/** A tiny "JPEG": the first bytes are what the server checks. */
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1]);

async function teacher(name: string, code: string) {
  const u = await account(name, "teacher", code);
  await prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(`${name}12345`) } });
  return u;
}

/**
 * The small week, its class in the catalogue, and three students: Asha and
 * Bina in BCA 1 A since September, Chand in BCA 1 B. Sara teaches 1 A in
 * periods 1 (09:00–09:50) and 3 (11:40–12:30) on Monday, Rohan in period 2.
 */
async function week() {
  await publishSmallWeek();
  await syncCatalog();
  const a = await prisma.section.findFirstOrThrow({ where: { yearNumber: 1, label: "A", stream: { code: "BCA" } } });
  const b = await prisma.section.create({ data: { streamId: a.streamId, yearNumber: 1, label: "B" } });
  const student = async (serial: number, name: string, sectionId: string, fatherName: string | null, from = "2026-09-01") => {
    const s = await prisma.student.create({
      data: { rollNo: `26BCA${String(serial).padStart(3, "0")}`, admissionYear: 2026, serial, name, sectionId, fatherName, phone: `98765${String(serial).padStart(5, "0")}` },
    });
    await prisma.studentPlacement.create({ data: { studentId: s.id, sectionId, fromDay: day(from) } });
    return s;
  };
  const asha = await student(1, "Asha Kumari", a.id, "Ramesh Prasad");
  const bina = await student(2, "Bina Das", a.id, null);
  const chand = await student(3, "Chand Oraon", b.id, "Birsa Oraon");
  await prisma.studentPhoto.create({ data: { studentId: asha.id, bytes: new Uint8Array(JPEG), mime: "image/jpeg" } });
  await prisma.studentPhoto.create({ data: { studentId: chand.id, bytes: new Uint8Array(JPEG), mime: "image/jpeg" } });
  const sara = await teacher("sara", "SARA");
  const rohan = await teacher("rohan", "ROHAN");
  // Both came in on Monday morning: only a teacher who is in takes a class.
  await markIn("ms-sara", "Ms. Sara", mon(8, 45));
  await markIn("mr-rohan", "Mr. Rohan", mon(8, 45));
  return { a, b, asha, bina, chand, sara, rohan };
}

/** The teacher's own arrival for Monday, as the attendance desk writes it. */

const P1 = { date: MONDAY, period: 1, classId: "bca1a" };
const P3 = { ...P1, period: 3 };
const code = (s: { rollNo: string }) => makePass(s.rollNo, 1);
const teacherIdOf = async (key: string) => (await prisma.teacherKey.findUniqueOrThrow({ where: { key } })).teacherId;

/** Moves a student to another class from a day, as the Students page does: student and placements together. */
async function move(studentId: string, sectionId: string, from: string) {
  await prisma.$transaction([
    prisma.studentPlacement.updateMany({ where: { studentId, toDay: null }, data: { toDay: day(from), endReason: "MOVED" } }),
    prisma.studentPlacement.create({ data: { studentId, sectionId, fromDay: day(from) } }),
    prisma.student.update({ where: { id: studentId }, data: { sectionId } }),
  ]);
}

describe("opening a class's attendance", () => {
  it("puts every student of the class on the sheet, absent", async () => {
    const { sara } = await week();
    const sheet = await openSheet(sara.id, P1, mon(9, 2));
    expect(sheet).toMatchObject({ className: "BCA 1st sem · A", subjectName: "Programming in C", teacherName: "Ms. Sara", startsAt: "09:00", streamCode: "BCA", canScan: true, canEdit: true, present: 0, total: 2 });
    expect(sheet.students.map((s) => [s.rollNo, s.name, s.phone, s.hasPhoto, s.present])).toEqual([
      ["26BCA001", "Asha Kumari", "9876500001", true, false],
      ["26BCA002", "Bina Das", "9876500002", false, false],
    ]);
    // Opening again gives the same sheet.
    expect((await openSheet(sara.id, P1, mon(9, 30))).id).toBe(sheet.id);
  });

  it("is only for the class's own teacher, from five minutes before it starts", async () => {
    const { sara, rohan } = await week();
    await expect(openSheet(rohan.id, P1, mon(9, 2))).rejects.toThrow(/Ms. Sara's/);
    await expect(openSheet(sara.id, P1, mon(8, 50))).rejects.toThrow(/not started yet/);
    await expect(openSheet(sara.id, { ...P1, period: 2 }, mon(10, 0))).rejects.toThrow(/Mr. Rohan's/);
    await expect(openSheet(sara.id, { ...P1, period: 6 }, mon(15, 0))).rejects.toThrow(/not found|No/i);
    expect((await openSheet(sara.id, P1, mon(8, 55))).total).toBe(2);
    // A registrar has no classes.
    const office = await account("office", "registrar");
    await expect(openSheet(office.id, P1, mon(9, 2))).rejects.toThrow(/Only a teacher/);
  });

  it("a missed class can be taken until 48 hours after it ended, not later", async () => {
    const { sara } = await week();
    // Period 3 ends 12:30 on Monday: Wednesday 12:30 is the last moment.
    await expect(openSheet(sara.id, P3, later(2, 12, 31))).rejects.toThrow(/up to 48 hours/);
    const sheet = await openSheet(sara.id, P3, later(2, 12, 30));
    expect(sheet).toMatchObject({ canScan: false, canEdit: true });
    // Taken already: it still opens to read after that, but can no longer be changed.
    expect(await openSheet(sara.id, P3, later(9, 10, 0))).toMatchObject({ id: sheet.id, canEdit: false });
  });

  it("goes to the cover teacher while a cover is in place", async () => {
    const { sara, rohan } = await week();
    const cover = await prisma.coverAssignment.create({
      data: { date: MONDAY, period: 1, sectionId: "bca1a", absentKey: "ms-sara", absentName: "Ms. Sara", coverKey: "mr-rohan", coverName: "Mr. Rohan",
        absentTeacherId: await teacherIdOf("ms-sara"), coverTeacherId: await teacherIdOf("mr-rohan") },
    });
    await expect(openSheet(sara.id, P1, mon(9, 2))).rejects.toThrow(/Mr. Rohan's/);
    expect((await openSheet(rohan.id, P1, mon(9, 2))).teacherName).toBe("Mr. Rohan");

    const rohanDay = (await myMeetings(rohan.id, 1, mon(9, 5))).meetings;
    expect(rohanDay.map((m) => [m.period, m.cover, m.sheet?.total ?? null])).toEqual([[1, true, 2], [2, false, null]]);
    // Sara still sees her class, named as Rohan's to take and taken by him; it never opens for her.
    const saraDay = (await myMeetings(sara.id, 1, mon(9, 5))).meetings;
    expect(saraDay.map((m) => [m.period, m.coveredBy, m.takenBy, m.sheet, m.canOpen])).toEqual([
      [1, "Mr. Rohan", "Mr. Rohan", null, false], [3, null, null, null, false],
    ]);
    expect(rohanDay.map((m) => [m.coveredBy, m.takenBy])).toEqual([[null, null], [null, null]]);

    // Released: Sara's own class again, but Rohan took it, so his sheet stays his.
    await prisma.coverAssignment.update({ where: { id: cover.id }, data: { releasedAt: new Date() } });
    await expect(openSheet(sara.id, P1, mon(9, 10))).rejects.toThrow(/Mr. Rohan has already taken/);
    const handedBack = (await myMeetings(sara.id, 1, mon(9, 10))).meetings.find((m) => m.period === 1)!;
    expect([handedBack.coveredBy, handedBack.takenBy, handedBack.sheet, handedBack.canOpen]).toEqual([null, "Mr. Rohan", null, false]);
  });

  it("a covered class with no register says who was to take it, and nobody as having taken it", async () => {
    const { sara } = await week();
    await prisma.coverAssignment.create({
      data: { date: MONDAY, period: 1, sectionId: "bca1a", absentKey: "ms-sara", absentName: "Ms. Sara", coverKey: "mr-rohan", coverName: "Mr. Rohan",
        absentTeacherId: await teacherIdOf("ms-sara"), coverTeacherId: await teacherIdOf("mr-rohan") },
    });
    const p1 = (await myMeetings(sara.id, 1, mon(18, 0))).meetings.find((m) => m.period === 1)!;
    expect([p1.coveredBy, p1.takenBy, p1.sheet, p1.canOpen]).toEqual(["Mr. Rohan", null, null, false]);
    // Her own class that nobody took: no one named, and she may still take it late.
    const p3 = (await myMeetings(sara.id, 1, mon(18, 0))).meetings.find((m) => m.period === 3)!;
    expect([p3.coveredBy, p3.takenBy, p3.sheet, p3.canOpen]).toEqual([null, null, null, true]);
  });

  it("counts a moved student in the new class from the day of the move", async () => {
    const { sara, b, bina } = await week();
    await move(bina.id, b.id, MONDAY);
    const sheet = await openSheet(sara.id, P1, mon(9, 2));
    expect(sheet.students.map((s) => s.name)).toEqual(["Asha Kumari"]);
  });

  it("adds a student placed in the class later that day, and never takes one off", async () => {
    const { sara, a, chand } = await week();
    const first = await openSheet(sara.id, P1, mon(9, 2));
    await move(chand.id, a.id, MONDAY);
    expect((await openSheet(sara.id, P1, mon(9, 20))).total).toBe(3);
    await prisma.studentPlacement.deleteMany({ where: { studentId: chand.id, sectionId: a.id } });
    expect((await openSheet(sara.id, P1, mon(9, 25))).total).toBe(3);
    expect(first.total).toBe(2);
  });

  it("makes one sheet when two phones open it at once", async () => {
    const { sara } = await week();
    const [x, y] = await Promise.all([openSheet(sara.id, P1, mon(9, 2)), openSheet(sara.id, P1, mon(9, 2))]);
    expect(x.id).toBe(y.id);
    expect(await prisma.classAttendance.count()).toBe(1);
    expect(await prisma.studentAttendance.count()).toBe(2);
  });
});

describe("a teacher who is not in", () => {
  const notIn = () => prisma.attendanceMark.deleteMany({ where: { teacherKey: "ms-sara" } });

  it("cannot start a class's attendance until they are marked in that day", async () => {
    const { sara } = await week();
    await notIn();
    await expect(openSheet(sara.id, P1, mon(9, 2))).rejects.toMatchObject({ status: 403, code: "not_in" });
    await markIn("ms-sara", "Ms. Sara", mon(9, 1), "LATE");
    expect((await openSheet(sara.id, P1, mon(9, 2))).total).toBe(2);
  });

  it("on leave: no class at all", async () => {
    const { sara } = await week();
    await markIn("ms-sara", "Ms. Sara", null, "ON_LEAVE");
    await expect(openSheet(sara.id, P1, mon(9, 2))).rejects.toMatchObject({ status: 403, code: "on_leave" });
  });

  it("marked in after a class ended: that class is refused, a later one opens", async () => {
    const { sara } = await week();
    await markIn("ms-sara", "Ms. Sara", mon(10, 0), "LATE");
    await expect(openSheet(sara.id, P1, mon(10, 5))).rejects.toMatchObject({ status: 403, code: "came_after" });
    expect((await openSheet(sara.id, P3, mon(11, 40))).total).toBe(2);
  });

  it("put on leave after opening a register: scanning and changing marks stop, reading stays", async () => {
    const { sara, asha } = await week();
    const sheet = await openSheet(sara.id, P1, mon(9, 2));
    await markIn("ms-sara", "Ms. Sara", null, "ON_LEAVE");
    await expect(scan(sara.id, sheet.id, code(asha), mon(9, 5))).rejects.toMatchObject({ code: "on_leave" });
    await expect(setMark(sara.id, sheet.id, asha.id, true, mon(9, 5))).rejects.toMatchObject({ code: "on_leave" });
    expect((await getSheet(sara.id, sheet.id, mon(9, 5))).present).toBe(0);
  });

  it("a register shows its switches off, with the reason, while the teacher is away (they would only be refused)", async () => {
    const { sara } = await week();
    const sheet = await openSheet(sara.id, P1, mon(9, 2));
    expect(await getSheet(sara.id, sheet.id, mon(9, 5))).toMatchObject({ canScan: true, canEdit: true, away: null });
    await markIn("ms-sara", "Ms. Sara", null, "ON_LEAVE");
    expect(await getSheet(sara.id, sheet.id, mon(9, 5))).toMatchObject({ canScan: false, canEdit: false, away: "on_leave" });
  });

  it("the day's classes say why they cannot be taken", async () => {
    const { sara } = await week();
    await notIn();
    const m = await myMeetings(sara.id, 1, mon(9, 2));
    expect(m.meetings.map((x) => [x.period, x.canOpen, x.away])).toEqual([[1, false, "not_in"], [3, false, "not_in"]]);
    await markIn("ms-sara", "Ms. Sara", mon(10, 0), "LATE");
    const late = await myMeetings(sara.id, 1, mon(11, 40));
    expect(late.meetings.map((x) => [x.period, x.canOpen, x.away])).toEqual([[1, false, "came_after"], [3, true, null]]);
  });

  it("over the API: refused with a reason, and the cover teacher's own arrival is what counts", async () => {
    await week();
    await prisma.coverAssignment.create({
      data: { date: MONDAY, period: 1, sectionId: "bca1a", absentKey: "ms-sara", absentName: "Ms. Sara", coverKey: "mr-rohan", coverName: "Mr. Rohan",
        absentTeacherId: await teacherIdOf("ms-sara"), coverTeacherId: await teacherIdOf("mr-rohan") },
    });
    await markIn("ms-sara", "Ms. Sara", null, "ON_LEAVE");
    await prisma.attendanceMark.deleteMany({ where: { teacherKey: "mr-rohan" } });
    clock(mon(9, 2));
    const r = await authed(app, "rohan", "rohan12345");
    const refused = await r.post("/api/class-attendance/open").send(P1);
    expect(refused.status).toBe(403);
    expect(JSON.stringify(refused.body)).toContain("not_in");
    await markIn("mr-rohan", "Mr. Rohan", mon(8, 58));
    const ok = await r.post("/api/class-attendance/open").send(P1);
    expect(ok.status).toBeLessThan(300);
    expect(ok.body.teacherName).toBe("Mr. Rohan");
  });
});

describe("scanning", () => {
  it("marks a scanned student present once, with their photo, full name and father's name", async () => {
    const { sara, asha, bina, chand } = await week();
    const sheet = await openSheet(sara.id, P1, mon(9, 2));
    expect(await scan(sara.id, sheet.id, code(asha), mon(9, 3))).toMatchObject({
      result: "marked", present: 1, total: 2,
      student: { name: "Asha Kumari", fatherName: "Ramesh Prasad", hasPhoto: true, rollNo: "26BCA001" },
    });
    expect(await scan(sara.id, sheet.id, code(asha).toLowerCase(), mon(9, 4))).toMatchObject({ result: "already", present: 1 });
    expect(await scan(sara.id, sheet.id, code(bina), mon(9, 4))).toMatchObject({ result: "marked", student: { fatherName: null, hasPhoto: false }, present: 2 });
    // Another class's student: who they are and their class, nothing private.
    expect(await scan(sara.id, sheet.id, code(chand), mon(9, 4))).toMatchObject({
      result: "not_in_class", student: { name: "Chand Oraon", className: "BCA 1 B", fatherName: null, hasPhoto: false },
    });
    expect(await scan(sara.id, sheet.id, makePass("26BCA999", 1), mon(9, 4))).toMatchObject({ result: "unknown", student: null });
    expect(await scan(sara.id, sheet.id, "CTS1:something", mon(9, 4))).toMatchObject({ result: "not_a_code", student: null });
    const row = await prisma.studentAttendance.findFirstOrThrow({ where: { studentId: asha.id } });
    expect(row).toMatchObject({ present: true, how: "SCAN", markedByUserId: sara.id });
  });

  it("refuses a code anyone could make, a forged one and a replaced one, and logs each", async () => {
    const { sara, asha, bina } = await week();
    const sheet = await openSheet(sara.id, P1, mon(9, 2));
    // The plain roll-number code from before codes were signed: anyone can print it for a friend.
    expect(await scan(sara.id, sheet.id, studentCode(asha.rollNo), mon(9, 3))).toMatchObject({ result: "unsigned", student: { fatherName: null, hasPhoto: false }, present: 0 });
    // A made-up signature.
    const good = code(asha);
    const forged = good.slice(0, -1) + (good.endsWith("A") ? "B" : "A");
    expect(await scan(sara.id, sheet.id, forged, mon(9, 3))).toMatchObject({ result: "forged", present: 0 });
    // A new card for Bina: her old code stops, the new one works.
    const old = code(bina);
    const office = await account("office", "registrar");
    const renewed = await renewPass(office.id, bina.id);
    expect(await scan(sara.id, sheet.id, old, mon(9, 4))).toMatchObject({ result: "old", present: 0 });
    expect(await scan(sara.id, sheet.id, renewed.code, mon(9, 4))).toMatchObject({ result: "marked", present: 1 });

    expect(await prisma.studentAttendance.count({ where: { present: true } })).toBe(1);
    const audit = await prisma.auditLog.findMany({ where: { action: "class_attendance.wrong_code" }, orderBy: { createdAt: "asc" } });
    expect(audit.map((a) => (a.detail as { result: string; rollNo: string }))).toMatchObject([
      { result: "unsigned", rollNo: "26BCA001" }, { result: "forged", rollNo: "26BCA001" }, { result: "old", rollNo: "26BCA002" },
    ]);
  });

  it("is open only from 5 minutes before the class until 10 minutes after it", async () => {
    const { sara, asha, bina } = await week();
    const sheet = await openSheet(sara.id, P1, mon(8, 55));
    expect(await scan(sara.id, sheet.id, code(asha), mon(8, 55))).toMatchObject({ result: "marked" });
    expect(await scan(sara.id, sheet.id, code(bina), mon(10, 0))).toMatchObject({ result: "marked" });
    await expect(scan(sara.id, sheet.id, code(asha), mon(10, 1))).rejects.toMatchObject({ status: 422, code: "scan_closed" });
    await expect(scan(sara.id, sheet.id, code(asha), later(1, 9, 5))).rejects.toMatchObject({ code: "scan_closed" });
    expect((await getSheet(sara.id, sheet.id, mon(10, 1))).canScan).toBe(false);
  });

  it("slows a teacher down after ten wrong codes in a row", async () => {
    const { sara, asha } = await week();
    const sheet = await openSheet(sara.id, P1, mon(9, 0));
    for (let i = 0; i < 10; i++) await scan(sara.id, sheet.id, studentCode(asha.rollNo), mon(9, 1));
    await expect(scan(sara.id, sheet.id, code(asha), mon(9, 2))).rejects.toMatchObject({ status: 429, code: "too_many_wrong_codes" });
    // Ten minutes on, the good code goes through.
    expect(await scan(sara.id, sheet.id, code(asha), mon(9, 12))).toMatchObject({ result: "marked" });
  });
});

describe("changing marks by hand", () => {
  it("is allowed until 48 hours after the class, then the sheet is kept as it is", async () => {
    const { sara, asha, bina } = await week();
    const sheet = await openSheet(sara.id, P1, mon(9, 2));
    // Period 1 ends 09:50 on Monday.
    const wed = await setMark(sara.id, sheet.id, asha.id, true, later(2, 9, 50));
    expect(wed).toMatchObject({ present: 1, canEdit: true });
    expect(wed.editableUntil).toBe(later(2, 9, 50).toISOString());
    await expect(setMark(sara.id, sheet.id, bina.id, true, later(2, 9, 51))).rejects.toMatchObject({ status: 422, code: "sheet_closed" });
    await expect(setMark(sara.id, sheet.id, asha.id, false, later(5, 9, 0))).rejects.toThrow(/48 hours/);
    const kept = await getSheet(sara.id, sheet.id, later(30, 9, 0));
    expect(kept).toMatchObject({ present: 1, canEdit: false, canScan: false });
  });

  it("over the API: only the class's teacher sees or changes it, and each change is in the audit log", async () => {
    const { sara, asha, bina } = await week();
    const sheet = await openSheet(sara.id, P1, mon(9, 2));
    clock(mon(9, 5));
    const s = await authed(app, "sara", "sara12345");
    const r = await authed(app, "rohan", "rohan12345");

    expect((await r.get(`/api/class-attendance/${sheet.id}`)).status).toBe(403);
    expect((await r.put(`/api/class-attendance/${sheet.id}/students/${asha.id}`).send({ present: true })).status).toBe(403);
    expect((await r.post(`/api/class-attendance/${sheet.id}/scan`).send({ code: code(asha) })).status).toBe(403);

    const scanned = await s.post(`/api/class-attendance/${sheet.id}/scan`).send({ code: code(bina) });
    expect(scanned.body).toMatchObject({ result: "marked", present: 1 });
    const on = await s.put(`/api/class-attendance/${sheet.id}/students/${asha.id}`).send({ present: true });
    expect(on.status).toBe(200);
    expect(on.body.present).toBe(2);
    const off = await s.put(`/api/class-attendance/${sheet.id}/students/${bina.id}`).send({ present: false });
    expect(off.body.students.map((x: { present: boolean; how: string }) => [x.present, x.how])).toEqual([[true, "by_hand"], [false, "by_hand"]]);
    expect((await s.put(`/api/class-attendance/${sheet.id}/students/${asha.id}`).send({ present: "yes" })).status).toBe(422);

    const audit = await prisma.auditLog.findMany({ where: { action: "class_attendance.mark" }, orderBy: { createdAt: "asc" } });
    // Two rows can share one millisecond, so compare them by roll no., not by the order they came back in.
    const rows = audit.map((a) => a.detail as { rollNo: string; present: boolean }).sort((x, y) => x.rollNo.localeCompare(y.rollNo));
    expect(rows).toMatchObject([
      { rollNo: "26BCA001", present: true },
      { rollNo: "26BCA002", present: false },
    ]);
    expect((await s.get(`/api/class-attendance/${sheet.id}`)).body.present).toBe(1);

    // Two days on: read only.
    vi.setSystemTime(later(2, 10, 0));
    const closed = await s.put(`/api/class-attendance/${sheet.id}/students/${bina.id}`).send({ present: true });
    expect([closed.status, closed.body.error.code]).toEqual([422, "sheet_closed"]);
    const closedScan = await s.post(`/api/class-attendance/${sheet.id}/scan`).send({ code: code(bina) });
    expect([closedScan.status, closedScan.body.error.code]).toEqual([422, "scan_closed"]);
  });

  it("keeps the scanned code and the father's name out of the system log", async () => {
    const { sara, asha } = await week();
    const sheet = await openSheet(sara.id, P1, mon(9, 2));
    clock(mon(9, 5));
    const s = await authed(app, "sara", "sara12345");
    resetLogForTests();
    const res = await s.post(`/api/class-attendance/${sheet.id}/scan`).send({ code: code(asha) });
    expect(res.body.student.fatherName).toBe("Ramesh Prasad");
    const text = JSON.stringify(recent());
    expect(text).toContain("classAttendance");
    expect(text).not.toContain(code(asha));
    expect(text).not.toContain("Ramesh");
  });
});

describe("students' photos", () => {
  it("a teacher sees the photo only of a student on their own sheet", async () => {
    const { sara, asha, chand } = await week();
    const sheet = await openSheet(sara.id, P1, mon(9, 2));
    clock(mon(9, 5));
    const s = await authed(app, "sara", "sara12345");
    const r = await authed(app, "rohan", "rohan12345");
    const mine = await s.get(`/api/class-attendance/${sheet.id}/students/${asha.id}/photo`);
    expect(mine.status).toBe(200);
    expect(mine.headers["content-type"]).toBe("image/jpeg");
    expect(mine.headers["cache-control"]).toBe("private, no-store");
    expect(mine.headers["x-content-type-options"]).toBe("nosniff");
    expect((await r.get(`/api/class-attendance/${sheet.id}/students/${asha.id}/photo`)).status).toBe(403);
    // Chand has a photo but is not in this class.
    expect((await s.get(`/api/class-attendance/${sheet.id}/students/${chand.id}/photo`)).status).toBe(404);
  });

  it("the office adds and removes them, with the contacts permission, pictures only", async () => {
    const { asha, bina } = await week();
    const dev = await authed(app);
    const put = await dev.put(`/api/students/${bina.id}/photo`).set("Content-Type", "image/jpeg").send(JPEG);
    expect(put.status).toBe(200);
    expect((await dev.get(`/api/students/${bina.id}/photo`)).status).toBe(200);
    // Not a picture, whatever it is called; too big.
    const html = await dev.put(`/api/students/${bina.id}/photo`).set("Content-Type", "image/jpeg").send(Buffer.from("<script>alert(1)</script>"));
    expect(html.status).toBe(422);
    const big = Buffer.concat([JPEG, Buffer.alloc(400 * 1024)]);
    expect((await dev.put(`/api/students/${bina.id}/photo`).set("Content-Type", "image/jpeg").send(big)).status).toBe(413);
    expect((await dev.delete(`/api/students/${bina.id}/photo`)).status).toBe(204);
    expect((await dev.get(`/api/students/${bina.id}/photo`)).status).toBe(404);

    // Someone who manages students but may not see contacts: no photos either way.
    await prisma.role.create({ data: { key: "clerk", name: "Clerk", permissions: { create: [{ permissionKey: "students.read" }, { permissionKey: "students.manage" }] } } });
    const clerkUser = await account("clerk", "clerk");
    await prisma.user.update({ where: { id: clerkUser.id }, data: { passwordHash: await hashPassword("clerk12345") } });
    const clerk = await authed(app, "clerk", "clerk12345");
    expect((await clerk.get(`/api/students/${asha.id}/photo`)).status).toBe(403);
    expect((await clerk.put(`/api/students/${asha.id}/photo`).set("Content-Type", "image/jpeg").send(JPEG)).status).toBe(403);
    expect((await clerk.delete(`/api/students/${asha.id}/photo`)).status).toBe(403);
    // A teacher has no students permission at all.
    const s = await authed(app, "sara", "sara12345");
    expect((await s.get(`/api/students/${asha.id}/photo`)).status).toBe(403);

    const audit = await prisma.auditLog.findMany({ where: { action: { in: ["student.photo_set", "student.photo_removed"] } } });
    expect(audit.map((a) => a.action).sort()).toEqual(["student.photo_removed", "student.photo_set"]);
  });
});

describe("students' codes for the office", () => {
  it("only with the student sign-ins permission: print, renew, read", async () => {
    const { asha } = await week();
    const dev = await authed(app);
    const list = await dev.get(`/api/student-codes?ids=${asha.id}`);
    expect(list.body).toEqual([{ studentId: asha.id, rollNo: "26BCA001", code: code(asha) }]);
    expect((await dev.post("/api/student-codes/check").send({ code: code(asha) })).body).toMatchObject({ result: "good", student: { rollNo: "26BCA001" } });
    const renewed = await dev.post(`/api/student-codes/${asha.id}/renew`);
    expect(renewed.body.code).not.toBe(code(asha));
    expect((await dev.post("/api/student-codes/check").send({ code: code(asha) })).body.result).toBe("old");

    const s = await authed(app, "sara", "sara12345");
    expect((await s.get(`/api/student-codes?ids=${asha.id}`)).status).toBe(403);
    expect((await s.post(`/api/student-codes/${asha.id}/renew`)).status).toBe(403);
    expect((await s.post("/api/student-codes/check").send({ code: renewed.body.code })).status).toBe(403);
  });

  it("one QR code per student: the code scanned in class also signs them in to the student portal, and nowhere else", async () => {
    const { asha } = await week();
    for (const typed of [code(asha), code(asha).toLowerCase()]) {
      const r = await request(app).post("/api/auth/qr-login").send({ code: typed }).expect(200);
      expect(r.body.user).toMatchObject({ kind: "STUDENT", role: { key: "student" }, mustChangePassword: false });
      expect(r.body.permissions).toEqual([]);
      await request(app).get("/api/student/home").set("Authorization", `Bearer ${r.body.token}`).expect(200);
      await request(app).get("/api/students").set("Authorization", `Bearer ${r.body.token}`).expect(403);
    }
  });
});

describe("a teacher's classes", () => {
  it("lists the day's classes, newest first, with counts once taken", async () => {
    const { sara, asha } = await week();
    const before = await myMeetings(sara.id, 1, mon(8, 0));
    expect(before.meetings.map((m) => [m.period, m.subjectName, m.canOpen, m.sheet])).toEqual([[1, "Programming in C", false, null], [3, "Programming in C", false, null]]);
    const sheet = await openSheet(sara.id, P1, mon(9, 2));
    await setMark(sara.id, sheet.id, asha.id, true, mon(9, 3));
    const after = await myMeetings(sara.id, 1, mon(9, 10));
    expect(after.meetings.map((m) => [m.period, m.canOpen, m.sheet && `${m.sheet.present} of ${m.sheet.total}`])).toEqual([[1, true, "1 of 2"], [3, false, null]]);
    // A week later Monday's classes are still listed, but no longer open to take.
    const week2 = await myMeetings(sara.id, 8, new Date(2026, 8, 28, 8, 0));
    expect(week2.meetings.filter((m) => m.date === MONDAY).map((m) => [m.period, m.canOpen])).toEqual([[1, false], [3, false]]);
    expect(week2.meetings[0].date).toBe("2026-09-28");
  });

  it("lists past sheets by stream and class, a page at a time, and never another teacher's", async () => {
    const { sara, rohan, asha } = await week();
    const p1 = await openSheet(sara.id, P1, mon(9, 2));
    await setMark(sara.id, p1.id, asha.id, true, mon(9, 3));
    const p3 = await openSheet(sara.id, P3, mon(11, 40));
    await openSheet(rohan.id, { ...P1, period: 2 }, mon(10, 0));

    const all = await mySheets(sara.id, {}, later(2, 10, 0));
    expect(all.items.map((s) => [s.id, s.streamCode, `${s.present} of ${s.total}`, s.canEdit])).toEqual([
      [p3.id, "BCA", "0 of 2", true],
      [p1.id, "BCA", "1 of 2", false],
    ]);
    expect(all.classes).toEqual([{ classId: "bca1a", className: "BCA 1st sem · A", streamCode: "BCA" }]);
    expect((await mySheets(sara.id, { classId: "bca1a" })).items).toHaveLength(2);
    expect((await mySheets(sara.id, { classId: "bca2a" })).items).toHaveLength(0);
    expect((await mySheets(sara.id, { stream: "BCA" })).items).toHaveLength(2);
    expect((await mySheets(sara.id, { stream: "BBA" })).items).toHaveLength(0);
    const page1 = await mySheets(sara.id, { limit: 1 });
    const page2 = await mySheets(sara.id, { limit: 1, before: page1.items[0].id });
    expect([page1.items[0].id, page2.items[0].id]).toEqual([p3.id, p1.id]);

    // Over the API, and only for a teacher.
    clock(mon(12, 0));
    const r = await authed(app, "rohan", "rohan12345");
    const rohans = await r.get("/api/class-attendance/sheets");
    expect(rohans.body.items.map((s: { period: number }) => s.period)).toEqual([2]);
    const dev = await authed(app);
    expect((await dev.get("/api/class-attendance/sheets")).status).toBe(403);
  });
});
