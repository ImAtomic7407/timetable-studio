import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetDomain, prisma, authed } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { college, studentClient } from "./studentFixture.js";
import { account } from "./weekFixture.js";
import { hashPassword } from "../src/auth/password.js";
import { makePass } from "../src/services/studentPass.js";
import { notificationsSent } from "../src/services/notifyMany.js";
import { resetLibraryLimits } from "../src/services/library.js";

const app = createApp();
beforeEach(async () => {
  resetLibraryLimits();
  await resetDomain();
});
afterEach(() => { vi.useRealTimers(); });

/** Monday 7 December 2026 (or later days of that week), college time. */
const dec = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m);
const clock = (at: Date) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at);
};

async function setUp() {
  const c = await college(app);
  const lib = await account("libby", "librarian");
  await prisma.user.update({ where: { id: lib.id }, data: { passwordHash: await hashPassword("libby12345") } });
  const librarian = await authed(app, "libby", "libby12345");
  const asha = await studentClient(app, c.asha.id);
  const ashaUser = (await prisma.studentAccount.findUniqueOrThrow({ where: { studentId: c.asha.id } })).userId;
  const card = (s: { rollNo: string }) => makePass(s.rollNo, 1);
  return { c, lib, librarian, asha, ashaUser, card };
}

const inbox = async (userId: string) => {
  await notificationsSent();
  return (await prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: "asc" }, select: { kind: true, title: true } }));
};

describe("library desk: scanning in and out", () => {
  it("first scan starts a visit, a second within 5 minutes waits, a later one counts the time", async () => {
    const { c, librarian, ashaUser, card } = await setUp();
    clock(dec(7, 9, 0));
    await librarian.post(`/api/library/students/${c.asha.id}/grants`).send({ month: "2026-12", minutes: 60 }).expect(200);

    clock(dec(7, 10, 0));
    const first = await librarian.post("/api/library/scan").send({ code: card(c.asha) }).expect(200);
    expect(first.body).toMatchObject({ action: "in", student: { id: c.asha.id, name: "Asha Kumari", rollNo: "26BCA001", hasPhoto: false } });
    expect(first.body.student.className).toBeTruthy();
    expect(Object.keys(first.body.student).sort()).toEqual(["className", "hasPhoto", "id", "name", "rollNo"]);
    expect((await librarian.get("/api/library/inside").expect(200)).body.map((v: { student: { id: string } }) => v.student.id)).toEqual([c.asha.id]);

    clock(dec(7, 10, 3));
    const again = await librarian.post("/api/library/scan").send({ code: card(c.asha) }).expect(200);
    expect(again.body.action).toBe("wait");
    expect(new Date(again.body.waitUntil).getTime()).toBe(dec(7, 10, 5).getTime());

    clock(dec(7, 10, 50));
    const out = await librarian.post("/api/library/scan").send({ code: card(c.asha) }).expect(200);
    expect(out.body).toMatchObject({ action: "out", visit: { minutes: 50 } });
    expect((await librarian.get("/api/library/inside").expect(200)).body).toEqual([]);

    const card1 = (await librarian.get(`/api/library/students/${c.asha.id}`).expect(200)).body;
    expect(card1.months.at(-1)).toMatchObject({ month: "2026-12", given: 60, done: 50, left: 10 });
    expect(card1.days[0]).toMatchObject({ day: "2026-12-07", total: 50, fixed: null });

    // A second visit finishes the month's hours.
    clock(dec(7, 11, 0));
    await librarian.post("/api/library/scan").send({ code: card(c.asha) }).expect(200);
    clock(dec(7, 11, 15));
    await librarian.post("/api/library/scan").send({ code: card(c.asha) }).expect(200);
    expect((await inbox(ashaUser)).map((n) => n.title)).toEqual([
      "Library: 1 h added for December",
      "Library: 50 m counted today",
      "Library: 15 m counted today",
      "Library hours for December done",
    ]);
  });

  it("the same card scanned twice at once starts one visit", async () => {
    const { c, librarian, card } = await setUp();
    clock(dec(7, 10, 0));
    const both = await Promise.all([1, 2].map(() => librarian.post("/api/library/scan").send({ code: card(c.asha) })));
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect(both.map((r) => r.body.action).sort()).toEqual(["in", "wait"]);
    expect(await prisma.libraryVisit.count({ where: { studentId: c.asha.id } })).toBe(1);
  });

  it("yesterday's open visit is closed as not scanned out and counts nothing", async () => {
    const { c, librarian, card } = await setUp();
    clock(dec(7, 16, 0));
    await librarian.post("/api/library/scan").send({ code: card(c.asha) }).expect(200);
    clock(dec(8, 10, 0));
    expect((await librarian.get("/api/library/inside").expect(200)).body).toEqual([]);
    expect((await prisma.libraryVisit.findFirstOrThrow({ where: { studentId: c.asha.id } })).state).toBe("NOT_SCANNED_OUT");
    // The next scan starts a new visit instead of ending yesterday's.
    expect((await librarian.post("/api/library/scan").send({ code: card(c.asha) }).expect(200)).body.action).toBe("in");
    const days = (await librarian.get(`/api/library/students/${c.asha.id}`).expect(200)).body.days;
    expect(days.find((d: { day: string }) => d.day === "2026-12-07")).toMatchObject({ total: 0 });
  });

  it("cancelling a visit in progress wipes only that visit and tells the student", async () => {
    const { c, librarian, ashaUser, card } = await setUp();
    clock(dec(7, 10, 0));
    await librarian.post("/api/library/scan").send({ code: card(c.asha) });
    clock(dec(7, 10, 30));
    const done = (await librarian.post("/api/library/scan").send({ code: card(c.asha) })).body.visit.id as string;
    clock(dec(7, 11, 0));
    const open = (await librarian.post("/api/library/scan").send({ code: card(c.asha) })).body.visit.id as string;
    await librarian.post(`/api/library/visits/${open}/cancel`).expect(200);
    expect((await librarian.get("/api/library/inside").expect(200)).body).toEqual([]);
    // A finished visit cannot be cancelled; the day keeps its 30 minutes.
    await librarian.post(`/api/library/visits/${done}/cancel`).expect(409);
    await librarian.post("/api/library/visits/nope/cancel").expect(404);
    const day = (await librarian.get(`/api/library/students/${c.asha.id}`).expect(200)).body.days[0];
    expect(day).toMatchObject({ day: "2026-12-07", total: 30 });
    expect(day.visits.map((v: { state: string }) => v.state).sort()).toEqual(["CANCELLED", "OUT"]);
    expect((await inbox(ashaUser)).map((n) => n.title)).toContain("Library: today's visit from 11:00 was not counted");
  });
});

describe("library: correcting a day", () => {
  it("changes the day's total and keeps every visit and every earlier correction", async () => {
    const { c, librarian, card } = await setUp();
    clock(dec(7, 10, 0));
    await librarian.post("/api/library/scan").send({ code: card(c.asha) });
    clock(dec(7, 10, 30));
    await librarian.post("/api/library/scan").send({ code: card(c.asha) });
    const before = await prisma.libraryVisit.findMany({ where: { studentId: c.asha.id }, orderBy: { inAt: "asc" } });

    clock(dec(9, 12, 0));
    await librarian.put(`/api/library/students/${c.asha.id}/days/2026-12-07`).send({ minutes: 90, reason: "Scanner was down" }).expect(200);
    await librarian.put(`/api/library/students/${c.asha.id}/days/2026-12-07`).send({ minutes: 60, reason: "Counted twice" }).expect(200);
    const day = (await librarian.get(`/api/library/students/${c.asha.id}`).expect(200)).body.days.find((d: { day: string }) => d.day === "2026-12-07");
    expect(day.total).toBe(60);
    expect(day.fixed).toMatchObject({ minutes: 60, reason: "Counted twice", by: "Libby" });
    expect(day.fixes.map((f: { minutes: number }) => f.minutes)).toEqual([60, 90]);
    expect(await prisma.libraryVisit.findMany({ where: { studentId: c.asha.id }, orderBy: { inAt: "asc" } })).toEqual(before);
  });

  it("refuses a day still to come, a missing reason and a made-up date", async () => {
    const { c, librarian } = await setUp();
    clock(dec(9, 12, 0));
    await librarian.put(`/api/library/students/${c.asha.id}/days/2026-12-10`).send({ minutes: 30, reason: "Ahead of time" }).expect(422);
    await librarian.put(`/api/library/students/${c.asha.id}/days/2026-12-07`).send({ minutes: 30 }).expect(422);
    await librarian.put(`/api/library/students/${c.asha.id}/days/2026-12-07`).send({ minutes: 30, reason: "ok" }).expect(422);
    await librarian.put(`/api/library/students/${c.asha.id}/days/2026-02-30`).send({ minutes: 30, reason: "Scanner was down" }).expect(422);
    await librarian.put(`/api/library/students/${c.asha.id}/days/2026-12-07`).send({ minutes: -5, reason: "Scanner was down" }).expect(422);
    await librarian.put(`/api/library/students/${c.asha.id}/days/2026-12-07`).send({ minutes: 721, reason: "Scanner was down" }).expect(422);
  });
});

describe("library: giving hours", () => {
  it("gives in 30-minute steps for this month or next, and takes back only with a reason", async () => {
    const { c, librarian } = await setUp();
    let tick = 0;
    const give = (body: object) => {
      clock(dec(7, 9, tick++));
      return librarian.post(`/api/library/students/${c.asha.id}/grants`).send(body);
    };
    await give({ month: "2026-12", minutes: 45 }).expect(422);
    await give({ month: "2026-12", minutes: 0 }).expect(422);
    await give({ month: "2026-12", minutes: 2430 }).expect(422);
    await give({ month: "2026-11", minutes: 60 }).expect(422);
    await give({ month: "2027-02", minutes: 60 }).expect(422);
    await give({ month: "2026-12", minutes: 60 }).expect(200);
    await give({ month: "2027-01", minutes: 120, reason: "Late to class twice" }).expect(200);
    // Taking back: needs a reason, and never more than is owed.
    await give({ month: "2026-12", minutes: -30 }).expect(422);
    await give({ month: "2026-12", minutes: -90, reason: "Given by mistake" }).expect(422);
    await give({ month: "2026-12", minutes: -30, reason: "Given by mistake" }).expect(200);
    const body = (await librarian.get(`/api/library/students/${c.asha.id}`).expect(200)).body;
    expect(body.months.at(-1)).toMatchObject({ month: "2026-12", given: 30, owed: 30 });
    expect(body.grants.map((g: { minutes: number; by: string }) => [g.minutes, g.by])).toEqual([[-30, "Libby"], [120, "Libby"], [60, "Libby"]]);
    // Mon 7 → Thu 31 Dec without Sundays: 22 days; 30 minutes over 22 days is 5 a day.
    expect(body.pace).toEqual({ daysLeft: 22, perDay: 5 });
  });

  it("refuses a student who has left", async () => {
    const { c, librarian, card } = await setUp();
    await prisma.student.update({ where: { id: c.bina.id }, data: { status: "LEFT" } });
    clock(dec(7, 9, 0));
    await librarian.post(`/api/library/students/${c.bina.id}/grants`).send({ month: "2026-12", minutes: 60 }).expect(422);
    await librarian.post("/api/library/scan").send({ code: card(c.bina) }).expect(422);
  });
});

describe("library: refusals", () => {
  it("teachers and the registrar cannot use any library route", async () => {
    const { c, librarian, card } = await setUp();
    clock(dec(7, 10, 0));
    const v = (await librarian.post("/api/library/scan").send({ code: card(c.asha) })).body.visit.id;
    for (const who of [c.sara, c.office]) {
      await who.post("/api/library/scan").send({ code: card(c.asha) }).expect(403);
      await who.get("/api/library/inside").expect(403);
      await who.post(`/api/library/visits/${v}/cancel`).expect(403);
      await who.get(`/api/library/students/${c.asha.id}`).expect(403);
      await who.post(`/api/library/students/${c.asha.id}/grants`).send({ month: "2026-12", minutes: 60 }).expect(403);
      await who.put(`/api/library/students/${c.asha.id}/days/2026-12-07`).send({ minutes: 30, reason: "Scanner was down" }).expect(403);
    }
  });

  it("an old or forged card is refused and noted, and many in a row slow the desk down", async () => {
    const { c, librarian, dev } = await setUp().then(async (s) => ({ ...s, dev: s.c.dev }));
    clock(dec(7, 10, 0));
    await dev.post(`/api/student-codes/${c.asha.id}/renew`).expect(200);
    const old = makePass(c.asha.rollNo, 1);
    const r1 = await librarian.post("/api/library/scan").send({ code: old }).expect(422);
    expect(r1.body.error.code).toBe("card_replaced");
    const forged = makePass(c.bina.rollNo, 1).slice(0, -2) + "zz";
    const r2 = await librarian.post("/api/library/scan").send({ code: forged }).expect(422);
    expect(r2.body.error.code).toBe("card_not_ours");
    await librarian.post("/api/library/scan").send({ code: "hello" }).expect(422);
    const noted = await prisma.auditLog.findMany({ where: { action: "library.bad_code" }, select: { detail: true } });
    expect(noted.map((a) => (a.detail as { result: string }).result).sort()).toEqual(["forged", "old"]);
    for (let i = 0; i < 8; i++) await librarian.post("/api/library/scan").send({ code: forged });
    await librarian.post("/api/library/scan").send({ code: makePass(c.bina.rollNo, 1) }).expect(429);
  });

  it("a librarian cannot raise their own powers or read contacts", async () => {
    const { c, librarian, lib } = await setUp();
    const role = await prisma.role.findUniqueOrThrow({ where: { key: "librarian" } });
    await librarian.put(`/api/roles/${role.id}`).send({ permissions: ["library.desk", "library.hours", "students.contacts"] }).expect(403);
    await librarian.post("/api/roles").send({ key: "boss", name: "Boss", permissions: ["users.manage"] }).expect(403);
    await librarian.put(`/api/users/${lib.id}`).send({ roleId: role.id }).expect(403);
    const profile = await librarian.get(`/api/students/${c.asha.id}/profile`).expect(200);
    expect(JSON.stringify(profile.body)).not.toContain("9876500001");
    await librarian.get(`/api/students/${c.asha.id}/photo`).expect(403);
  });

  it("the desk sees a photo only of a student who came today", async () => {
    const { c, librarian, card } = await setUp();
    clock(dec(7, 10, 0));
    await librarian.get(`/api/library/students/${c.asha.id}/photo`).expect(404);
    await librarian.post("/api/library/scan").send({ code: card(c.asha) });
    // Asha has no photo: still 404, but for that reason, not refused.
    const r = await librarian.get(`/api/library/students/${c.asha.id}/photo`);
    expect(r.status).toBe(404);
    expect(r.body.error.code).toBe("no_photo");
  });
});

describe("library: the student's own hours", () => {
  it("Asha sees her month and last days; there is no way to name another student", async () => {
    const { c, librarian, asha, card } = await setUp();
    clock(dec(7, 9, 0));
    await librarian.post(`/api/library/students/${c.asha.id}/grants`).send({ month: "2026-12", minutes: 120 }).expect(200);
    clock(dec(7, 10, 0));
    await librarian.post("/api/library/scan").send({ code: card(c.asha) });
    clock(dec(7, 10, 40));
    await librarian.post("/api/library/scan").send({ code: card(c.asha) });
    const mine = (await asha.get("/api/student/library").expect(200)).body;
    expect(mine.month).toMatchObject({ month: "2026-12", given: 120, done: 40, left: 80 });
    expect(mine.pace).toEqual({ daysLeft: 22, perDay: 5 });
    expect(mine.days).toEqual([{ day: "2026-12-07", total: 40 }]);
    expect(JSON.stringify(mine)).not.toContain("Libby");
    const bina = await studentClient(app, c.bina.id);
    expect((await bina.get("/api/student/library").expect(200)).body).toMatchObject({ month: null, days: [] });
    await bina.get(`/api/student/library/${c.asha.id}`).expect(404);
    // Staff routes are fenced off from a student's sign-in.
    expect((await asha.get(`/api/library/students/${c.asha.id}`)).status).toBe(403);
  });
});

describe("scan a card to open a student", () => {
  it("returns only the student's id, and only to someone who may see students", async () => {
    const { c, librarian, card } = await setUp();
    clock(dec(7, 10, 0));
    const r = await librarian.post("/api/students/by-code").send({ code: card(c.asha) }).expect(200);
    expect(r.body).toEqual({ studentId: c.asha.id });
    await c.sara.post("/api/students/by-code").send({ code: card(c.asha) }).expect(403);
    await librarian.post("/api/students/by-code").send({ code: card(c.asha).slice(0, -2) + "zz" }).expect(422);
    await librarian.post("/api/students/by-code").send({ code: "26BCA999" }).expect(422);
  });
});
