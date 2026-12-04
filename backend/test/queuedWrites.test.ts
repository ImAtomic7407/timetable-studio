import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { resetDomain, authed, prisma } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { account, markInBoth, mon, publishSmallWeek, MONDAY } from "./weekFixture.js";
import { hashPassword } from "../src/auth/password.js";
import { syncCatalog } from "../src/services/classCatalog.js";
import { openSheet, resetScanLimits, setMark } from "../src/services/classAttendance.js";
import { register, registers } from "../src/services/attendanceRecords.js";
import { purgeIdempotent } from "../src/http/middleware/idempotent.js";
import { makePass } from "../src/services/studentPass.js";
import { recent, resetLogForTests } from "../src/log/logger.js";

/**
 * Writes made on a phone away from the server and sent later
 * (docs/superpowers/specs/2026-11-20-offline-app-design.md, section 8).
 */
const app = createApp();
beforeEach(async () => {
  resetScanLimits();
  await resetDomain();
  await prisma.idempotentReply.deleteMany();
});
afterEach(() => vi.useRealTimers());

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const later = (days: number, h: number, m: number) => new Date(2026, 8, 21 + days, h, m);
const clock = (at: Date) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at);
};
const queued = (key: string, madeAt: Date, sentAt: Date) => ({ "Idempotency-Key": key, "X-Made-At": madeAt.toISOString(), "X-Sent-At": sentAt.toISOString() });

async function teacher(name: string, code: string) {
  const u = await account(name, "teacher", code);
  await prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(`${name}12345`) } });
  return u;
}

async function week() {
  await publishSmallWeek();
  await syncCatalog();
  const a = await prisma.section.findFirstOrThrow({ where: { yearNumber: 1, label: "A", stream: { code: "BCA" } } });
  const student = async (serial: number, name: string) => {
    const s = await prisma.student.create({ data: { rollNo: `26BCA${String(serial).padStart(3, "0")}`, admissionYear: 2026, serial, name, sectionId: a.id } });
    await prisma.studentPlacement.create({ data: { studentId: s.id, sectionId: a.id, fromDay: day("2026-09-01") } });
    return s;
  };
  const asha = await student(1, "Asha Kumari");
  const bina = await student(2, "Bina Das");
  const sara = await teacher("sara", "SARA");
  const rohan = await teacher("rohan", "ROHAN");
  await markInBoth();
  return { asha, bina, sara, rohan };
}

const P1 = { date: MONDAY, period: 1, classId: "bca1a" };
const code = (s: { rollNo: string }) => makePass(s.rollNo, 1);
const markedOf = async (sheetId: string, studentId: string) => prisma.studentAttendance.findUniqueOrThrow({ where: { sheetId_studentId: { sheetId, studentId } } });

describe("sending the same write twice", () => {
  it("answers the second with the first reply and writes nothing again", async () => {
    const { sara, asha, bina } = await week();
    const sheet = await openSheet(sara.id, P1, mon(9, 2));
    clock(mon(9, 6));
    const s = await authed(app, "sara", "sara12345");
    const h = queued("scan-1", mon(9, 5), mon(9, 6));
    const first = await s.post(`/api/class-attendance/${sheet.id}/scan`).set(h).send({ code: code(asha) });
    expect(first.body).toMatchObject({ result: "marked", present: 1 });
    // The teacher then takes Asha off by hand; a resend of the first scan must not mark her again.
    expect((await s.put(`/api/class-attendance/${sheet.id}/students/${asha.id}`).send({ present: false })).status).toBe(200);
    const again = await s.post(`/api/class-attendance/${sheet.id}/scan`).set(h).send({ code: code(asha) });
    expect([again.status, again.body]).toEqual([first.status, first.body]);
    expect((await markedOf(sheet.id, asha.id)).present).toBe(false);
    expect((await markedOf(sheet.id, bina.id)).present).toBe(false);
    expect(await prisma.idempotentReply.count()).toBe(1);
  });

  it("keeps each person's keys apart: another person using the same key neither reads nor takes it", async () => {
    const { sara, rohan, asha } = await week();
    const sheet = await openSheet(sara.id, P1, mon(9, 2));
    clock(mon(9, 6));
    const s = await authed(app, "sara", "sara12345");
    const r = await authed(app, "rohan", "rohan12345");
    const h = queued("same-key", mon(9, 5), mon(9, 6));
    // Rohan (not the class's teacher) is refused; a refusal is not kept for anyone.
    expect((await r.post(`/api/class-attendance/${sheet.id}/scan`).set(h).send({ code: code(asha) })).status).toBe(403);
    const mine = await s.post(`/api/class-attendance/${sheet.id}/scan`).set(h).send({ code: code(asha) });
    expect(mine.status).toBe(200);
    expect(mine.body.result).toBe("marked");
    // Sara's success is hers alone: Rohan's resend with the same key is refused again, not handed her answer.
    expect((await r.post(`/api/class-attendance/${sheet.id}/scan`).set(h).send({ code: code(asha) })).status).toBe(403);
    expect(await prisma.idempotentReply.count({ where: { userId: sara.id } })).toBe(1);
    expect(await prisma.idempotentReply.count({ where: { userId: rohan.id } })).toBe(0);
  });

  it("refuses a key that is too long or has odd characters, and a write without a key still works", async () => {
    const { sara, asha } = await week();
    const sheet = await openSheet(sara.id, P1, mon(9, 2));
    clock(mon(9, 6));
    const s = await authed(app, "sara", "sara12345");
    for (const key of ["k".repeat(65), "has space", "a/b", ""]) {
      const res = await s.post(`/api/class-attendance/${sheet.id}/scan`).set("Idempotency-Key", key).send({ code: code(asha) });
      expect(res.status, key).toBe(key === "" ? 200 : 422);
    }
    expect(await prisma.idempotentReply.count()).toBe(0);
  });

  it("does not keep a refusal that may pass later (too many wrong codes)", async () => {
    const { sara } = await week();
    const sheet = await openSheet(sara.id, P1, mon(9, 2));
    clock(mon(9, 6));
    const s = await authed(app, "sara", "sara12345");
    for (let i = 0; i < 10; i++) await s.post(`/api/class-attendance/${sheet.id}/scan`).send({ code: `${makePass("26BCA001", 9)}` });
    const res = await s.post(`/api/class-attendance/${sheet.id}/scan`).set("Idempotency-Key", "slow-down").send({ code: "x" });
    expect(res.status).toBe(429);
    expect(await prisma.idempotentReply.count()).toBe(0);
  });

  it("forgets keys older than 7 days and keeps newer ones", async () => {
    const { sara } = await week();
    const old = new Date(Date.now() - 8 * 86_400_000);
    const fresh = new Date(Date.now() - 6 * 86_400_000);
    await prisma.idempotentReply.createMany({ data: [
      { userId: sara.id, key: "old", status: 200, body: {}, createdAt: old },
      { userId: sara.id, key: "new", status: 200, body: {}, createdAt: fresh },
    ] });
    expect(await purgeIdempotent()).toBe(1);
    expect((await prisma.idempotentReply.findMany()).map((r) => r.key)).toEqual(["new"]);
  });
});

describe("other things a phone may send later", () => {
  it("a message sent twice with one key is one message", async () => {
    await week();
    const s = await authed(app, "sara", "sara12345");
    const h = { "Idempotency-Key": "msg-1" };
    const one = await s.post("/api/messages/mine").set(h).send({ body: "Running late" });
    const two = await s.post("/api/messages/mine").set(h).send({ body: "Running late" });
    expect([one.status, two.status]).toEqual([201, 201]);
    expect(two.body).toEqual(one.body);
    expect(await prisma.message.count({ where: { body: "Running late" } })).toBe(1);
  });
});

describe("the time a write was made", () => {
  it("a phone whose clock is 3 hours fast is still judged on the right time", async () => {
    const { sara, asha } = await week();
    const sheet = await openSheet(sara.id, P1, mon(9, 2));
    clock(mon(9, 6)); // the server's clock
    const s = await authed(app, "sara", "sara12345");
    // The phone's clock reads 12:05 when she scans and 12:06 when it sends.
    const res = await s.post(`/api/class-attendance/${sheet.id}/scan`).set(queued("fast", mon(12, 5), mon(12, 6))).send({ code: code(asha) });
    expect(res.body.result).toBe("marked");
    const row = await markedOf(sheet.id, asha.id);
    expect(row.present).toBe(true);
    expect(row.markedAt!.getTime()).toBe(mon(9, 5).getTime());
  });

  it("a scan made inside the class but sent later is accepted at the time it was made", async () => {
    const { sara, asha } = await week();
    const sheet = await openSheet(sara.id, P1, mon(9, 2));
    clock(mon(11, 0));
    const s = await authed(app, "sara", "sara12345");
    const res = await s.post(`/api/class-attendance/${sheet.id}/scan`).set(queued("late-send", mon(9, 40), mon(11, 0))).send({ code: code(asha) });
    expect(res.body.result).toBe("marked");
    expect((await markedOf(sheet.id, asha.id)).markedAt!.getTime()).toBe(mon(9, 40).getTime());
  });

  it("a scan made after the scan window closed is refused, even if sent at once", async () => {
    const { sara, asha } = await week();
    const sheet = await openSheet(sara.id, P1, mon(9, 2));
    clock(mon(11, 0));
    const s = await authed(app, "sara", "sara12345");
    const res = await s.post(`/api/class-attendance/${sheet.id}/scan`).set(queued("closed", mon(10, 30), mon(11, 0))).send({ code: code(asha) });
    expect([res.status, res.body.error.code]).toEqual([422, "scan_closed"]);
    expect((await markedOf(sheet.id, asha.id)).present).toBe(false);
  });

  it("a write dated in the future is refused", async () => {
    const { sara, asha } = await week();
    const sheet = await openSheet(sara.id, P1, mon(9, 2));
    clock(mon(9, 6));
    const s = await authed(app, "sara", "sara12345");
    const far = await s.post(`/api/class-attendance/${sheet.id}/scan`).set(queued("future", mon(9, 20), mon(9, 6))).send({ code: code(asha) });
    expect(far.status).toBe(422);
    expect(far.body.error.code).toBe("made_in_future");
    // Half a minute ahead is only a tick of the clock.
    const near = await s.post(`/api/class-attendance/${sheet.id}/scan`).set(queued("tick", new Date(mon(9, 6).getTime() + 30_000), mon(9, 6))).send({ code: code(asha) });
    expect(near.status).toBe(200);
  });

  it("refuses a made-at without a sent-at, or one that is not a time", async () => {
    const { sara, asha } = await week();
    const sheet = await openSheet(sara.id, P1, mon(9, 2));
    clock(mon(9, 6));
    const s = await authed(app, "sara", "sara12345");
    const url = `/api/class-attendance/${sheet.id}/scan`;
    expect((await s.post(url).set({ "X-Made-At": mon(9, 5).toISOString() }).send({ code: code(asha) })).status).toBe(422);
    expect((await s.post(url).set({ "X-Made-At": "yesterday", "X-Sent-At": mon(9, 6).toISOString() }).send({ code: code(asha) })).status).toBe(422);
    expect((await s.post(url).set({ "X-Sent-At": mon(9, 6).toISOString() }).send({ code: code(asha) })).status).toBe(200);
  });

  it("an item sent more than 48 hours after the class ended is refused, however early it was made", async () => {
    const { sara, asha } = await week();
    const sheet = await openSheet(sara.id, P1, mon(9, 2));
    const sent = later(2, 10, 51); // class ended 09:50 Monday: 49 h later
    clock(sent);
    const s = await authed(app, "sara", "sara12345");
    const scanned = await s.post(`/api/class-attendance/${sheet.id}/scan`).set(queued("w1", mon(9, 40), sent)).send({ code: code(asha) });
    expect([scanned.status, scanned.body.error.code]).toEqual([422, "sheet_closed"]);
    const marked = await s.put(`/api/class-attendance/${sheet.id}/students/${asha.id}`).set(queued("w2", mon(9, 40), sent)).send({ present: true });
    expect([marked.status, marked.body.error.code]).toEqual([422, "sheet_closed"]);
    expect((await markedOf(sheet.id, asha.id)).present).toBe(false);
  });

  it("opening a class is judged on the time it was made", async () => {
    const { sara } = await week();
    clock(mon(9, 20));
    const s = await authed(app, "sara", "sara12345");
    const early = await s.post("/api/class-attendance/open").set(queued("o1", mon(8, 30), mon(9, 20))).send(P1);
    expect(early.status).toBe(422);
    const ok = await s.post("/api/class-attendance/open").set(queued("o2", mon(9, 2), mon(9, 20))).send(P1);
    expect(ok.status).toBe(200);
    expect(await prisma.classAttendance.count({ where: { offline: true } })).toBe(1);
    void sara;
  });
});

describe("a card scanned away from the server is checked as if online", () => {
  it("a forged or replaced card is refused, nothing is marked, and it is in the audit log", async () => {
    const { sara, asha } = await week();
    const sheet = await openSheet(sara.id, P1, mon(9, 2));
    clock(mon(9, 6));
    const s = await authed(app, "sara", "sara12345");
    const real = code(asha);
    const forged = `${real.slice(0, -3)}${real.endsWith("AAA") ? "BBB" : "AAA"}`;
    const res = await s.post(`/api/class-attendance/${sheet.id}/scan`).set(queued("forge", mon(9, 5), mon(9, 6))).send({ code: forged });
    expect(res.body.result).toBe("forged");
    expect((await markedOf(sheet.id, asha.id)).present).toBe(false);
    expect(await prisma.auditLog.count({ where: { action: "class_attendance.wrong_code" } })).toBe(1);
    // A refused card does not turn the register into an offline one.
    expect((await prisma.classAttendance.findUniqueOrThrow({ where: { id: sheet.id } })).offline).toBe(false);
  });
});

describe("a mark changed on the server after the phone made its own", () => {
  it("is not applied, and says who changed it and when", async () => {
    const { sara, asha } = await week();
    const sheet = await openSheet(sara.id, P1, mon(9, 2));
    await setMark(sara.id, sheet.id, asha.id, true, mon(9, 30));
    clock(mon(11, 0));
    const s = await authed(app, "sara", "sara12345");
    const res = await s.put(`/api/class-attendance/${sheet.id}/students/${asha.id}`).set(queued("c1", mon(9, 20), mon(11, 0))).send({ present: false });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe(`Not applied: changed by ${sara.name} at 09:30`);
    expect((await markedOf(sheet.id, asha.id)).present).toBe(true);
    // A mark that is newer than the server's change goes through.
    const ok = await s.put(`/api/class-attendance/${sheet.id}/students/${asha.id}`).set(queued("c2", mon(9, 40), mon(11, 0))).send({ present: false });
    expect(ok.status).toBe(200);
    expect((await markedOf(sheet.id, asha.id)).present).toBe(false);
  });

  it("a scan made before a hand change that took the student off is not applied", async () => {
    const { sara, asha } = await week();
    const sheet = await openSheet(sara.id, P1, mon(9, 2));
    await setMark(sara.id, sheet.id, asha.id, true, mon(9, 10));
    await setMark(sara.id, sheet.id, asha.id, false, mon(9, 30));
    clock(mon(11, 0));
    const s = await authed(app, "sara", "sara12345");
    const res = await s.post(`/api/class-attendance/${sheet.id}/scan`).set(queued("c3", mon(9, 20), mon(11, 0))).send({ code: code(asha) });
    expect(res.status).toBe(409);
    expect((await markedOf(sheet.id, asha.id)).present).toBe(false);
  });
});

describe("which registers are marked offline", () => {
  it("only those with a queued write, and the office sees it", async () => {
    const { sara, asha, bina } = await week();
    const sheet = await openSheet(sara.id, P1, mon(9, 2));
    clock(mon(9, 6));
    const s = await authed(app, "sara", "sara12345");
    expect((await s.post(`/api/class-attendance/${sheet.id}/scan`).send({ code: code(asha) })).status).toBe(200);
    expect((await prisma.classAttendance.findUniqueOrThrow({ where: { id: sheet.id } })).offline).toBe(false);
    expect((await register(sheet.id)).offline).toBe(false);

    expect((await s.post(`/api/class-attendance/${sheet.id}/scan`).set(queued("off", mon(9, 5), mon(9, 6))).send({ code: code(bina) })).status).toBe(200);
    expect((await prisma.classAttendance.findUniqueOrThrow({ where: { id: sheet.id } })).offline).toBe(true);
    expect((await register(sheet.id)).offline).toBe(true);
    expect((await registers({ from: MONDAY, to: MONDAY }, mon(9, 6))).items[0].offline).toBe(true);

    // The teacher's own sheet does not carry the word.
    const mine = await s.get(`/api/class-attendance/${sheet.id}`);
    expect(JSON.stringify(mine.body)).not.toMatch(/offline/i);
  });
});

describe("the mark key a phone signs its waiting marks with", () => {
  const DEVICE = "device-aaaaaaaaaaaaaaaaaaaaaa";
  const OTHER = "device-bbbbbbbbbbbbbbbbbbbbbb";
  const login = (username: string, device?: string) => {
    const r = request(app).post("/api/auth/login");
    if (device) r.set("X-Device-Id", device);
    return r.send({ username, password: `${username}12345` });
  };

  it("is given at sign-in, the same again on the same phone, and a different one for another phone or person", async () => {
    await week();
    const a = await login("sara", DEVICE);
    expect(a.status).toBe(200);
    expect(a.body.markKey).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(a.headers["cache-control"]).toBe("no-store");
    expect((await login("sara", DEVICE)).body.markKey).toBe(a.body.markKey);
    expect((await login("sara", OTHER)).body.markKey).not.toBe(a.body.markKey);
    expect((await login("rohan", DEVICE)).body.markKey).not.toBe(a.body.markKey);
  });

  it("is not given without a phone id, and is never in anyone else's reply, the log, the audit trail or the database", async () => {
    await week();
    expect((await login("sara")).body.markKey).toBeUndefined();
    resetLogForTests();
    const a = await login("sara", DEVICE);
    const key = a.body.markKey as string;
    const s = await authed(app, "sara", "sara12345");
    expect(JSON.stringify((await s.get("/api/auth/me")).body)).not.toContain(key);
    const dev = await authed(app);
    expect(JSON.stringify((await dev.get("/api/users")).body)).not.toContain(key);
    expect(JSON.stringify(recent())).not.toContain(key);
    expect(JSON.stringify(await prisma.auditLog.findMany())).not.toContain(key);
    // Nothing secret is stored: the device row holds only the numbers it is worked out from.
    expect(JSON.stringify(await prisma.knownDevice.findMany())).not.toContain(key);
  });

  it("a wrong password gets no key", async () => {
    await week();
    const bad = await request(app).post("/api/auth/login").set("X-Device-Id", DEVICE).send({ username: "sara", password: "nope-nope-1" });
    expect(bad.status).toBe(401);
    expect(JSON.stringify(bad.body)).not.toMatch(/markKey/);
  });
});
