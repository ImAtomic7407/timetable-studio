import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetDomain, authed, prisma } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { account, mon, publishSmallWeek, MONDAY as DATE } from "./weekFixture.js";
import { markByHand } from "../src/services/attendance.js";
import { assign, coverDay, releaseOnArrival, saveSettings } from "../src/services/cover.js";

const app = createApp();
beforeEach(resetDomain);

/** Rohan and Meena are in by 08:40; Sara (periods 1 and 3) is not. */
async function saraAway() {
  await publishSmallWeek();
  for (const key of ["mr-rohan", "ms-meena"]) await markByHand({ teacherKey: key, date: DATE, at: "08:40" }, undefined, mon(8, 40));
}

describe("cover suggestions", () => {
  it("ranks free teachers by the default weights, knowing the class first", async () => {
    await saraAway();
    const day = await coverDay(DATE, mon(8, 45));
    expect(day.items.map((i) => `${i.teacherKey}:${i.period}`)).toEqual(["ms-sara:1", "ms-sara:3"]);
    // Rohan: teaches the class 50, one period today 25×⅔, same subject 15, same stream 10.
    expect(day.items[0].suggestions.map((s) => [s.teacherId, s.score])).toEqual([["mr-rohan", 92], ["ms-meena", 25]]);
    expect(day.weights).toMatchObject({ teachesClass: 50, workload: 25, sameSubject: 15, sameStream: 10, heavyAt: 3 });
  });

  it("only suggests a teacher who is marked in, and says why the others cannot", async () => {
    await publishSmallWeek();
    const day = await coverDay(DATE, mon(8, 30));
    // Nobody is marked in yet, so nobody is offered.
    expect(day.items[0].suggestions).toEqual([]);
    expect(day.items[0].more).toEqual([]);
    expect(day.items[0].unavailable.map((u) => [u.teacherId, u.why])).toEqual([
      ["mr-rohan", "Not marked in today"],
      ["ms-meena", "Not marked in today"],
    ]);
    // Nor can one be assigned by hand.
    await expect(assign({ date: DATE, period: 1, sectionId: "bca1a", teacherKey: "ms-meena" }, undefined, mon(8, 30)))
      .rejects.toThrow(/not marked in today/);

    await markByHand({ teacherKey: "ms-meena", date: DATE, at: "08:40" }, undefined, mon(8, 40));
    const later = await coverDay(DATE, mon(8, 45));
    expect(later.items[0].suggestions.map((s) => s.teacherId)).toEqual(["ms-meena"]);
    // Rohan's own class needs cover too, so he stays out.
    expect(later.items[0].unavailable.map((u) => u.teacherId)).toEqual(["mr-rohan"]);
  });

  it("follows changed weights", async () => {
    await saraAway();
    await saveSettings({ teachesClass: 0, sameSubject: 0, sameStream: 0, workload: 100 });
    const day = await coverDay(DATE, mon(8, 45));
    // Meena has no classes at all today, so on workload alone she comes first.
    expect(day.items[0].suggestions[0]).toMatchObject({ teacherId: "ms-meena", score: 100 });
    await expect(saveSettings({ teachesClass: 0, sameSubject: 0, sameStream: 0, workload: 0 })).rejects.toThrow(/above 0/);
    expect((await saveSettings({ reset: true })).teachesClass).toBe(50);
  });
});

describe("assigning cover", () => {
  it("assigns, counts it toward the cover teacher's day, and tells them", async () => {
    await saraAway();
    const rohan = await account("rohan", "teacher", "ROHAN");
    const after = await assign({ date: DATE, period: 1, sectionId: "bca1a", teacherKey: "mr-rohan" }, undefined, mon(8, 45));
    expect(after.items[0].cover).toMatchObject({ teacherKey: "mr-rohan" });
    // Period 3: Rohan now has two periods today (his own and the cover).
    expect(after.items[1].suggestions[0]).toMatchObject({ teacherId: "mr-rohan", periodsToday: 2, score: 83 });
    const note = await prisma.notification.findFirstOrThrow({ where: { userId: rohan.id } });
    expect(note).toMatchObject({ kind: "cover.assigned", link: "myweek" });
  });

  it("refuses a teacher who is not free then", async () => {
    await saraAway();
    await expect(assign({ date: DATE, period: 2, sectionId: "bca1a", teacherKey: "ms-meena" }, undefined, mon(8, 45)))
      .rejects.toMatchObject({ status: 404 }); // period 2 does not need cover: Rohan is in
    await expect(assign({ date: DATE, period: 1, sectionId: "bca1a", teacherKey: "ms-sara" }, undefined, mon(8, 45)))
      .rejects.toMatchObject({ status: 409 });
  });

  it("gives the class back when its teacher arrives before it begins, not after", async () => {
    await saraAway();
    const rohan = await account("rohan", "teacher", "ROHAN");
    await assign({ date: DATE, period: 1, sectionId: "bca1a", teacherKey: "mr-rohan" }, undefined, mon(8, 45));
    await assign({ date: DATE, period: 3, sectionId: "bca1a", teacherKey: "ms-meena" }, undefined, mon(8, 46));

    // Sara arrives at 09:20: period 1 (09:00) is under way, period 3 (11:40) is not.
    await markByHand({ teacherKey: "ms-sara", date: DATE, at: "09:20" }, undefined, mon(9, 20));
    await releaseOnArrival(DATE, mon(9, 20));

    const live = await prisma.coverAssignment.findMany({ where: { releasedAt: null } });
    expect(live.map((a) => a.period)).toEqual([1]);
    const day = await coverDay(DATE, mon(9, 21));
    expect(day.items).toEqual([]); // Sara is in: nothing more needs cover
    expect(day.released).toMatchObject([{ period: 3, coverName: "Ms. Meena", reason: "arrived" }]);
    // Rohan keeps his: no release note for him.
    expect(await prisma.notification.count({ where: { userId: rohan.id, kind: "cover.released" } })).toBe(0);
  });
});

describe("a cover teacher who is away", () => {
  it("loses a cover still to come when marked on leave, and is told why", async () => {
    await saraAway();
    const meena = await account("meena", "teacher", "MEENA");
    await assign({ date: DATE, period: 3, sectionId: "bca1a", teacherKey: "ms-meena" }, undefined, mon(8, 46));

    await markByHand({ teacherKey: "ms-meena", date: DATE, status: "on_leave" }, undefined, mon(9, 0));
    await releaseOnArrival(DATE, mon(9, 0));

    expect(await prisma.coverAssignment.count({ where: { releasedAt: null } })).toBe(0);
    const day = await coverDay(DATE, mon(9, 1));
    expect(day.released).toMatchObject([{ period: 3, coverName: "Ms. Meena", reason: "away" }]);
    // Sara's period 3 needs cover again.
    expect(day.items.find((i) => i.period === 3)?.cover).toBeNull();
    const note = await prisma.message.findFirst({ where: { threadUserId: meena.id, coverId: { not: null } }, orderBy: { createdAt: "desc" } });
    expect(note?.body).toMatch(/You are on leave then/);
  });
});

describe("cover over HTTP", () => {
  // The routes read the real clock. Hold it at 07:00 on the fixture Monday so
  // "nothing has begun yet" stays true whatever day the suite runs.
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(mon(8, 55)); });
  afterEach(() => { vi.useRealTimers(); });

  it("assigns, releases when the teacher is marked in, and saves the weights", async () => {
    await publishSmallWeek();
    const dev = await authed(app);
    for (const key of ["mr-rohan", "ms-meena"]) {
      expect((await dev.post("/api/attendance/marks").send({ teacherKey: key, date: DATE, at: "08:40" })).status).toBe(200);
    }
    const assigned = await dev.post("/api/cover/assign").send({ date: DATE, period: 3, sectionId: "bca1a", teacherKey: "ms-meena" });
    expect(assigned.status, JSON.stringify(assigned.body)).toBe(200);
    expect(assigned.body.items.find((i: { period: number }) => i.period === 3).cover.teacherKey).toBe("ms-meena");

    // Marking Sara in before the day begins hands both periods back.
    expect((await dev.post("/api/attendance/marks").send({ teacherKey: "ms-sara", date: DATE, at: "08:50" })).status).toBe(200);
    const day = await dev.get(`/api/cover/day?date=${DATE}`);
    expect(day.body.items).toEqual([]);
    expect(day.body.released).toHaveLength(1);

    const saved = await dev.put("/api/cover/settings").send({ sameStream: 30, heavyAt: 4 });
    expect(saved.body).toMatchObject({ teachesClass: 50, sameStream: 30, heavyAt: 4 });
    expect((await dev.get("/api/cover/settings")).body.sameStream).toBe(30);
    expect((await dev.put("/api/cover/settings").send({ heavyAt: 0 })).status).toBe(422);
  });

  it("leave given to the cover teacher drops only the covers in that part of the day", async () => {
    await publishSmallWeek();
    const dev = await authed(app);
    for (const key of ["mr-rohan", "ms-meena"]) await dev.post("/api/attendance/marks").send({ teacherKey: key, date: DATE, at: "08:40" });
    // Sara is away: period 1 (morning) goes to Rohan, period 3 (after lunch) to Meena.
    expect((await dev.post("/api/cover/assign").send({ date: DATE, period: 1, sectionId: "bca1a", teacherKey: "mr-rohan" })).status).toBe(200);
    expect((await dev.post("/api/cover/assign").send({ date: DATE, period: 3, sectionId: "bca1a", teacherKey: "ms-meena" })).status).toBe(200);

    // Meena's morning leave does not touch her afternoon cover.
    expect((await dev.post("/api/leave").send({ teacherKey: "ms-meena", fromDate: DATE, part: "first_half" })).status).toBe(201);
    expect((await prisma.coverAssignment.findMany({ where: { releasedAt: null } })).map((a) => a.coverKey).sort()).toEqual(["mr-rohan", "ms-meena"]);

    // Rohan on leave in the morning loses period 1; Meena keeps period 3.
    expect((await dev.post("/api/leave").send({ teacherKey: "mr-rohan", fromDate: DATE, part: "first_half" })).status).toBe(201);
    const live = await prisma.coverAssignment.findMany({ where: { releasedAt: null } });
    expect(live.map((a) => [a.coverKey, a.period])).toEqual([["ms-meena", 3]]);
    const day = await dev.get(`/api/cover/day?date=${DATE}`);
    expect(day.body.released).toMatchObject([{ period: 1, coverName: "Mr. Rohan", reason: "away" }]);
  });
});
