import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { resetDomain, authed, loginToken, prisma, teacherFields } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { createAccount } from "../src/services/accounts.js";
import { issueQr } from "../src/services/qr.js";
import { mon, publishSmallWeek, MONDAY as DATE } from "./weekFixture.js";
import { changeTimes, dayView, gradeArrival, markByHand, scan } from "../src/services/attendance.js";

const app = createApp();

/** A teacher account linked to Sara, with a card. Returns the QR payload and typed code. */
async function saraCard() {
  const teacher = await prisma.teacher.upsert({ where: { employeeCode: "SARA" }, create: { employeeCode: "SARA", name: "Sara" }, update: {} });
  const role = await prisma.role.findUniqueOrThrow({ where: { key: "teacher" } });
  const user = await createAccount({ username: "sara", name: "Sara", passwordHash: "x", roleId: role.id, owner: { kind: "TEACHER", teacherId: teacher.id } }, { id: true });
  return issueQr(user.id);
}

beforeEach(async () => {
  await resetDomain();
});

describe("grading an arrival", () => {
  const times = { onTimeUntil: "09:00", halfDayAfter: "11:40" };
  it("is on time up to and including the line, late after it, half day after the half-day line", () => {
    expect(gradeArrival("08:40", times)).toEqual({ status: "ON_TIME", minutesLate: 0 });
    expect(gradeArrival("09:00", times)).toEqual({ status: "ON_TIME", minutesLate: 0 });
    expect(gradeArrival("09:23", times)).toEqual({ status: "LATE", minutesLate: 23 });
    expect(gradeArrival("11:40", times)).toEqual({ status: "LATE", minutesLate: 160 });
    expect(gradeArrival("11:41", times)).toEqual({ status: "HALF_DAY", minutesLate: 161 });
  });
});

describe("teacher attendance", () => {
  it("lists every teacher as not in until they are marked, with the classes that need cover", async () => {
    await publishSmallWeek();
    const view = await dayView(DATE, mon(8, 30));
    expect(view.weekday).toBe("Monday");
    expect(view.counts).toMatchObject({ total: 3, not_in: 3 });
    // Not in yet, with a class first, comes first.
    expect(view.teachers[0].key).toBe("ms-sara");
    expect(view.teachers.find((t) => t.key === "ms-meena")!.classes).toEqual([]);
    expect(view.needsCover.map((c) => `${c.teacherKey}:${c.period}`)).toEqual(["ms-sara:1", "mr-rohan:2", "ms-sara:3"]);
    expect(view.needsCover.every((c) => !c.started)).toBe(true);
  });

  it("marks a scanned card once; a second scan changes nothing and says when", async () => {
    await publishSmallWeek();
    const card = await saraCard();

    const first = await scan(card.payload, undefined, mon(9, 12));
    expect(first).toMatchObject({ outcome: "marked", status: "late", minutesLate: 12, teacher: { key: "ms-sara" } });

    const again = await scan(card.payload, undefined, mon(9, 30));
    expect(again.outcome).toBe("already");
    expect(new Date(again.arrivedAt!).getMinutes()).toBe(12);
    expect(await prisma.attendanceMark.count()).toBe(1);

    const view = await dayView(DATE, mon(9, 30));
    expect(view.counts).toMatchObject({ late: 1, not_in: 2 });
    // Sara is in: only Rohan's period is still owed cover.
    expect(view.needsCover.map((c) => c.teacherKey)).toEqual(["mr-rohan"]);
  });

  it("takes the typed card code as well as the QR, and refuses a card it cannot place", async () => {
    await publishSmallWeek();
    const card = await saraCard();
    const r = await scan(card.cardCode.toLowerCase(), undefined, mon(8, 55));
    expect(r).toMatchObject({ outcome: "marked", status: "on_time" });
    expect((await prisma.attendanceMark.findFirstOrThrow()).method).toBe("TYPED_CODE");

    await expect(scan("CTS1:nope.nope", undefined, mon(9, 0))).rejects.toMatchObject({ code: "card_unknown" });
  });

  it("refuses a card whose teacher is not on the published timetable", async () => {
    await publishSmallWeek();
    const teacher = await prisma.teacher.create({ data: { employeeCode: "NOBODY", name: "Nobody" } });
    const role = await prisma.role.findUniqueOrThrow({ where: { key: "teacher" } });
    const user = await createAccount({ username: "nobody", name: "Nobody", passwordHash: "x", roleId: role.id, owner: { kind: "TEACHER", teacherId: teacher.id } }, { id: true });
    const card = await issueQr(user.id);
    await expect(scan(card.payload, undefined, mon(9, 0))).rejects.toMatchObject({ code: "not_on_timetable" });
  });

  it("grades today's arrivals again when the on-time line moves, and one day's times leave the standing ones alone", async () => {
    await publishSmallWeek();
    const card = await saraCard();
    await scan(card.payload, undefined, mon(9, 5));

    let view = await changeTimes({ onTimeUntil: "09:10", date: DATE }, undefined, mon(9, 20));
    expect(view.times).toMatchObject({ onTimeUntil: "09:10", changedForDay: true, standing: { onTimeUntil: "09:00" } });
    expect(view.teachers.find((t) => t.key === "ms-sara")!.status).toBe("on_time");

    view = await changeTimes({ date: DATE, reset: true }, undefined, mon(9, 21));
    expect(view.times.changedForDay).toBe(false);
    expect(view.teachers.find((t) => t.key === "ms-sara")).toMatchObject({ status: "late", minutesLate: 5 });

    await expect(changeTimes({ onTimeUntil: "12:00" }, undefined, mon(9, 22))).rejects.toMatchObject({ status: 422 });
  });

  it("marks, corrects and clears by hand, and logs each change", async () => {
    await publishSmallWeek();
    let view = await markByHand({ teacherKey: "mr-rohan", at: "11:50" }, undefined, mon(12, 0));
    expect(view.teachers.find((t) => t.key === "mr-rohan")!.status).toBe("half_day");
    // His period 2 was missed and has begun — it stays in the list as started.
    view = await markByHand({ teacherKey: "ms-sara", status: "on_leave" }, undefined, mon(12, 0));
    expect(view.needsCover.filter((c) => c.teacherKey === "ms-sara").every((c) => c.reason === "on_leave")).toBe(true);
    view = await markByHand({ teacherKey: "mr-rohan", status: "not_in" }, undefined, mon(12, 1));
    expect(view.teachers.find((t) => t.key === "mr-rohan")!.status).toBe("not_in");
    expect(view.needsCover.find((c) => c.teacherKey === "mr-rohan")!.started).toBe(true);
    expect(await prisma.auditLog.count({ where: { action: { startsWith: "attendance." } } })).toBe(3);
  });

  it("is open to the registrar and closed to teachers", async () => {
    await publishSmallWeek();
    const dev = await authed(app);
    const registrar = await prisma.role.findUniqueOrThrow({ where: { key: "registrar" } });
    const teacher = await prisma.role.findUniqueOrThrow({ where: { key: "teacher" } });
    await dev.post("/api/users").send({ username: "reg", name: "Reg", roleId: registrar.id, password: "reg12345" });
    await dev.post("/api/users").send({ username: "tea", name: "Tea", roleId: teacher.id, password: "tea12345", ...(await teacherFields("teacher", "tea")) });
    const reg = await loginToken(app, "reg", "reg12345");
    const tea = await loginToken(app, "tea", "tea12345");

    const ok = await request(app).get(`/api/attendance/day?date=${DATE}`).set("Authorization", `Bearer ${reg}`);
    expect(ok.status).toBe(200);
    expect(ok.body.counts.total).toBe(3);
    const no = await request(app).get("/api/attendance/day").set("Authorization", `Bearer ${tea}`);
    expect(no.status).toBe(403);

    const card = await saraCard();
    const first = await request(app).post("/api/attendance/scan").set("Authorization", `Bearer ${reg}`).send({ code: card.payload });
    expect(first.status).toBe(200);
    expect(first.body.outcome).toBe("marked");
    const second = await request(app).post("/api/attendance/scan").set("Authorization", `Bearer ${reg}`).send({ code: card.payload });
    expect(second.body.outcome).toBe("already");
  });
});

describe("teacher attendance holds up", () => {
  it("refuses to mark a day that has not come yet, or an arrival later than now", async () => {
    await publishSmallWeek();
    await expect(markByHand({ teacherKey: "mr-rohan", date: "2026-09-22", at: "08:50" }, undefined, mon(12, 0)))
      .rejects.toMatchObject({ status: 422, message: expect.stringMatching(/not come yet/) });
    await expect(markByHand({ teacherKey: "mr-rohan", date: "2026-09-22", status: "on_leave" }, undefined, mon(12, 0)))
      .rejects.toMatchObject({ status: 422 });
    await expect(markByHand({ teacherKey: "mr-rohan", at: "15:00" }, undefined, mon(12, 0)))
      .rejects.toMatchObject({ status: 422, message: expect.stringMatching(/later than now/) });
    expect(await prisma.attendanceMark.count()).toBe(0);
    // An earlier day at any time is a correction and stays allowed.
    await markByHand({ teacherKey: "mr-rohan", date: "2026-09-19", at: "15:00" }, undefined, mon(12, 0));
    expect(await prisma.attendanceMark.count()).toBe(1);
  });

  it("an office 'on time' carries no late minutes, and a change of times leaves the office's call alone", async () => {
    await publishSmallWeek();
    let view = await markByHand({ teacherKey: "mr-rohan", at: "09:30", status: "on_time", note: "Bus broke down" }, undefined, mon(10, 0));
    expect(view.teachers.find((t) => t.key === "mr-rohan")).toMatchObject({ status: "on_time", minutesLate: 0 });
    // Graded from the clock (no status given): follows the new times.
    await markByHand({ teacherKey: "ms-sara", at: "09:05" }, undefined, mon(10, 0));
    view = await changeTimes({ onTimeUntil: "08:45", date: DATE }, undefined, mon(10, 5));
    expect(view.teachers.find((t) => t.key === "mr-rohan")).toMatchObject({ status: "on_time", minutesLate: 0 });
    expect(view.teachers.find((t) => t.key === "ms-sara")).toMatchObject({ status: "late", minutesLate: 20 });
  });

  it("clearing a mark someone else just cleared is not an error", async () => {
    await publishSmallWeek();
    await markByHand({ teacherKey: "mr-rohan", at: "08:50" }, undefined, mon(9, 0));
    await Promise.all([
      markByHand({ teacherKey: "mr-rohan", status: "not_in" }, undefined, mon(9, 1)),
      markByHand({ teacherKey: "mr-rohan", status: "not_in" }, undefined, mon(9, 1)),
    ]);
    expect(await prisma.attendanceMark.count()).toBe(0);
  });

  it("shows one person once even when two timetable names point at them, marked under either", async () => {
    await publishSmallWeek();
    const meena = await prisma.teacher.upsert({ where: { employeeCode: "MEENA" }, create: { employeeCode: "MEENA", name: "Meena" }, update: {} });
    await prisma.teacherKey.upsert({ where: { key: "ms-meena" }, create: { key: "ms-meena", teacherId: meena.id }, update: { teacherId: meena.id } });
    // Rohan's timetable name was merged into Meena (a duplicate entry for one person).
    await prisma.teacherKey.upsert({ where: { key: "mr-rohan" }, create: { key: "mr-rohan", teacherId: meena.id }, update: { teacherId: meena.id } });
    await markByHand({ teacherKey: "ms-meena", at: "08:50" }, undefined, mon(9, 0));
    const view = await dayView(DATE, mon(9, 30));
    const rows = view.teachers.filter((t) => t.key === "ms-meena" || t.key === "mr-rohan");
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("on_time");
    expect(view.counts.total).toBe(2);
    // Her classes under either name are hers: none need cover.
    expect(view.needsCover.filter((c) => c.teacherKey === "ms-meena" || c.teacherKey === "mr-rohan")).toEqual([]);
  });

  it("leaves a teacher who has left off the desk list, but their classes still need cover", async () => {
    await publishSmallWeek();
    const rohan = await prisma.teacherKey.findUnique({ where: { key: "mr-rohan" } })
      ?? { teacherId: (await prisma.teacher.create({ data: { employeeCode: "ROHAN", name: "Rohan" } })).id };
    await prisma.teacherKey.upsert({ where: { key: "mr-rohan" }, create: { key: "mr-rohan", teacherId: rohan.teacherId }, update: {} });
    await prisma.teacher.update({ where: { id: rohan.teacherId }, data: { status: "LEFT", leftOn: new Date("2026-09-20") } });
    const view = await dayView(DATE, mon(8, 0));
    expect(view.teachers.find((t) => t.key === "mr-rohan")).toBeUndefined();
    expect(view.counts.total).toBe(2);
    expect(view.needsCover.some((c) => c.teacherKey === "mr-rohan")).toBe(true);
    // The day before they left, they are still listed.
    const before = await dayView("2026-09-19", mon(8, 0));
    expect(before.teachers.some((t) => t.key === "mr-rohan")).toBe(true);
  });
});
