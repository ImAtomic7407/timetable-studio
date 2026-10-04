import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { resetDomain, authed, loginToken, prisma } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { issueQr } from "../src/services/qr.js";
import { mon, publishSmallWeek, MONDAY as DATE } from "./weekFixture.js";
import { changeTimes, dayView, gradeArrival, markByHand, scan } from "../src/services/attendance.js";

const app = createApp();

/** A teacher account linked to Sara, with a card. Returns the QR payload and typed code. */
async function saraCard() {
  const teacher = await prisma.teacher.create({ data: { employeeCode: "SARA", name: "Sara" } });
  const role = await prisma.role.findUniqueOrThrow({ where: { key: "teacher" } });
  const user = await prisma.user.create({
    data: { username: "sara", name: "Sara", passwordHash: "x", roleId: role.id, teacherId: teacher.id },
  });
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
    const user = await prisma.user.create({ data: { username: "nobody", name: "Nobody", passwordHash: "x", roleId: role.id, teacherId: teacher.id } });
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
    await dev.post("/api/users").send({ username: "tea", name: "Tea", roleId: teacher.id, password: "tea12345" });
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
