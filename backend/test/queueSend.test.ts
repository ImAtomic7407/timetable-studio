import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createHmac } from "node:crypto";
import { signedText, type QueueItem } from "@core";
import { resetDomain, prisma } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { account, markIn, markInBoth, mon, publishSmallWeek, MONDAY } from "./weekFixture.js";
import { hashPassword } from "../src/auth/password.js";
import { syncCatalog } from "../src/services/classCatalog.js";
import { openSheet, resetScanLimits, setMark } from "../src/services/classAttendance.js";
import { register } from "../src/services/attendanceRecords.js";
import { revokeDevices } from "../src/services/birthCheck.js";
import { resetQueueLimits } from "../src/http/routes/queue.js";
import { purgeIdempotent } from "../src/http/middleware/idempotent.js";
import { makePass } from "../src/services/studentPass.js";
import { recent, resetLogForTests } from "../src/log/logger.js";

/** Marks a phone kept and sends with no sign-in (docs/superpowers/specs/2026-11-20-offline-app-design.md, section 8). */
const app = createApp();
const DEVICE = "device-aaaaaaaaaaaaaaaaaaaaaa";
const OTHER = "device-bbbbbbbbbbbbbbbbbbbbbb";

beforeEach(async () => {
  resetScanLimits();
  resetQueueLimits();
  await resetDomain();
});
afterEach(() => vi.useRealTimers());

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const clock = (at: Date) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at);
};

async function teacher(name: string, code: string) {
  const u = await account(name, "teacher", code);
  await prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(`${name}12345`), mustChangePassword: false } });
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

type Phone = { userId: string; key: string; deviceId: string };
async function phone(username: string, deviceId = DEVICE): Promise<Phone> {
  const r = await request(app).post("/api/auth/login").set("X-Device-Id", deviceId).send({ username, password: `${username}12345` });
  expect(r.status).toBe(200);
  return { userId: r.body.user.id, key: r.body.markKey, deviceId };
}
const sign = (key: string, i: Omit<QueueItem, "sig">): QueueItem => ({ ...i, sig: createHmac("sha256", key).update(signedText(i)).digest("base64url") });
let n = 0;
const scanItem = (p: Phone, student: { rollNo: string }, over: Partial<QueueItem> = {}): QueueItem =>
  sign(p.key, { itemId: `item-${++n}-aaaa`, kind: "attendance.scan", userId: p.userId, deviceId: p.deviceId, madeAt: mon(9, 5).toISOString(), payload: JSON.stringify({ ...P1, code: code(student) }), ...over });
const markItem = (p: Phone, studentId: string, present: boolean, over: Partial<QueueItem> = {}): QueueItem =>
  sign(p.key, { itemId: `item-${++n}-bbbb`, kind: "attendance.mark", userId: p.userId, deviceId: p.deviceId, madeAt: mon(9, 5).toISOString(), payload: JSON.stringify({ ...P1, studentId, present }), ...over });
const send = (items: QueueItem[], sentAt = mon(9, 6)) => request(app).post("/api/queue/send").set("X-Sent-At", sentAt.toISOString()).send({ items });
const outcome = (res: { body: { results: { outcome: string }[] } }, i = 0) => res.body.results[i].outcome;

describe("marks sent with no sign-in", () => {
  it("a signed scan is applied at the time it was made, with no session at all", async () => {
    const { asha } = await week();
    const p = await phone("sara");
    clock(mon(9, 6));
    const res = await send([scanItem(p, asha)]);
    expect(res.status).toBe(200);
    expect(res.body.results[0]).toMatchObject({ status: 200, outcome: "applied" });
    const sheet = await prisma.classAttendance.findFirstOrThrow({ where: { date: MONDAY, period: 1 } });
    const row = await markedOf(sheet.id, asha.id);
    expect(row.present).toBe(true);
    expect(row.markedAt!.getTime()).toBe(mon(9, 5).getTime());
    expect(sheet.offline).toBe(true);
    expect((await register(sheet.id)).offline).toBe(true);
    expect(res.headers["cache-control"]).toBe("no-store");
    // The answer says nothing about any student.
    expect(JSON.stringify(res.body)).not.toMatch(/Asha|26BCA|Kumari/);
  });

  it("a phone whose clock is 3 hours fast is judged on the right time", async () => {
    const { asha } = await week();
    const p = await phone("sara");
    clock(mon(9, 6));
    const res = await send([scanItem(p, asha, { madeAt: mon(12, 5).toISOString() })], mon(12, 6));
    expect(outcome(res)).toBe("applied");
    const sheet = await prisma.classAttendance.findFirstOrThrow({ where: { date: MONDAY, period: 1 } });
    expect((await markedOf(sheet.id, asha.id)).markedAt!.getTime()).toBe(mon(9, 5).getTime());
  });

  it("a hand mark is applied too, and items go through in the order listed", async () => {
    const { asha, bina } = await week();
    const p = await phone("sara");
    clock(mon(9, 6));
    const res = await send([markItem(p, asha.id, true), markItem(p, bina.id, true), markItem(p, asha.id, false)]);
    expect(res.body.results.map((r: { outcome: string }) => r.outcome)).toEqual(["applied", "applied", "applied"]);
    const sheet = await prisma.classAttendance.findFirstOrThrow({ where: { date: MONDAY, period: 1 } });
    expect((await markedOf(sheet.id, asha.id)).present).toBe(false);
    expect((await markedOf(sheet.id, bina.id)).present).toBe(true);
  });

  it("the same item sent again gets the first answer and writes nothing twice", async () => {
    const { asha } = await week();
    const p = await phone("sara");
    clock(mon(9, 6));
    const item = scanItem(p, asha);
    const one = await send([item]);
    const sheet = await prisma.classAttendance.findFirstOrThrow({ where: { date: MONDAY, period: 1 } });
    await setMark(p.userId, sheet.id, asha.id, false, mon(9, 7)); // changed by hand since
    clock(mon(9, 8));
    const two = await send([item], mon(9, 8));
    expect(two.body.results[0]).toMatchObject({ outcome: "applied", status: 200, repeated: true });
    expect(one.body.results[0].repeated).toBeUndefined();
    expect((await markedOf(sheet.id, asha.id)).present).toBe(false); // not marked again
    expect(await prisma.queuedItem.count()).toBe(1);
  });

  it("two copies of one item at the same moment are one write", async () => {
    const { asha } = await week();
    const p = await phone("sara");
    clock(mon(9, 6));
    const item = scanItem(p, asha);
    const [a, b] = await Promise.all([send([item]), send([item])]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(await prisma.queuedItem.count()).toBe(1);
    expect(await prisma.studentAttendance.count({ where: { present: true } })).toBe(1);
  });
});

describe("what is refused", () => {
  it("a made-up signature is not accepted, marks nothing and is not kept", async () => {
    const { asha } = await week();
    const p = await phone("sara");
    clock(mon(9, 6));
    const res = await send([{ ...scanItem(p, asha), sig: "A".repeat(43) }]);
    expect(res.body.results[0]).toMatchObject({ status: 401, outcome: "not_accepted" });
    expect(await prisma.studentAttendance.count({ where: { present: true } })).toBe(0);
    expect(await prisma.queuedItem.count()).toBe(0);
    expect(await prisma.classAttendance.count()).toBe(0);
  });

  it("an item changed after it was signed is not accepted", async () => {
    const { asha, bina } = await week();
    const p = await phone("sara");
    clock(mon(9, 6));
    const item = markItem(p, asha.id, false);
    for (const changed of [
      { ...item, payload: JSON.stringify({ ...P1, studentId: bina.id, present: true }) },
      { ...item, madeAt: mon(9, 4).toISOString() },
      { ...item, kind: "attendance.scan" as const },
      { ...item, itemId: "item-other-name" },
    ]) {
      expect(outcome(await send([changed]))).toBe("not_accepted");
    }
    expect(await prisma.queuedItem.count()).toBe(0);
  });

  it("another person's mark key, or another phone's, is not accepted", async () => {
    const { asha } = await week();
    const sara = await phone("sara");
    const rohan = await phone("rohan");
    const saraOther = await phone("sara", OTHER);
    clock(mon(9, 6));
    // Rohan's key on an item that says it is Sara's.
    expect(outcome(await send([scanItem({ ...sara, key: rohan.key }, asha)]))).toBe("not_accepted");
    // Sara's key from another phone, on this phone's id.
    expect(outcome(await send([scanItem({ ...sara, key: saraOther.key }, asha)]))).toBe("not_accepted");
    // A phone that never signed in online has no key.
    expect(outcome(await send([scanItem({ ...sara, deviceId: "device-cccccccccccccccccccccc" }, asha)]))).toBe("not_accepted");
    expect(await prisma.queuedItem.count()).toBe(0);
  });

  it("a stopped phone sends nothing, and after signing in on it again the old key no longer works", async () => {
    const { asha, bina } = await week();
    const p = await phone("sara");
    clock(mon(9, 6));
    const row = await prisma.knownDevice.findFirstOrThrow({ where: { userId: p.userId } });
    expect(await revokeDevices(p.userId, row.deviceHash)).toBe(1);
    expect(outcome(await send([scanItem(p, asha)]))).toBe("not_accepted");
    const again = await phone("sara");
    expect(again.key).not.toBe(p.key);
    expect(outcome(await send([scanItem(p, asha)]))).toBe("not_accepted");
    expect(outcome(await send([scanItem(again, bina)]))).toBe("applied");
  });

  it("a deactivated account, or one that must change its password, sends nothing", async () => {
    const { asha } = await week();
    const p = await phone("sara");
    clock(mon(9, 6));
    await prisma.user.update({ where: { id: p.userId }, data: { isActive: false } });
    expect(outcome(await send([scanItem(p, asha)]))).toBe("not_accepted");
    await prisma.user.update({ where: { id: p.userId }, data: { isActive: true, mustChangePassword: true } });
    expect(outcome(await send([scanItem(p, asha)]))).toBe("not_accepted");
    expect(await prisma.studentAttendance.count({ where: { present: true } })).toBe(0);
  });

  it("a class that is not this teacher's is refused and kept", async () => {
    const { asha } = await week();
    const rohan = await phone("rohan");
    clock(mon(9, 6));
    const res = await send([scanItem(rohan, asha)]);
    expect(res.body.results[0]).toMatchObject({ status: 403, outcome: "refused" });
    expect(await prisma.studentAttendance.count({ where: { present: true } })).toBe(0);
    expect(await prisma.queuedItem.count({ where: { applied: false } })).toBe(1);
  });

  it("a teacher not marked in that day, or on leave, is refused: the phone's own check is not trusted", async () => {
    const { asha } = await week();
    const p = await phone("sara");
    clock(mon(9, 6));
    await prisma.attendanceMark.delete({ where: { date_teacherKey: { date: MONDAY, teacherKey: "ms-sara" } } });
    const scanNotIn = await send([scanItem(p, asha)]);
    expect(scanNotIn.body.results[0]).toMatchObject({ status: 403, code: "not_in", outcome: "refused" });
    const markNotIn = await send([markItem(p, asha.id, true)]);
    expect(markNotIn.body.results[0]).toMatchObject({ status: 403, code: "not_in" });
    await markIn("ms-sara", "Ms. Sara", null, "ON_LEAVE");
    const onLeave = await send([scanItem(p, asha)]);
    expect(onLeave.body.results[0]).toMatchObject({ status: 403, code: "on_leave" });
    expect(await prisma.classAttendance.count()).toBe(0);
    expect(await prisma.studentAttendance.count({ where: { present: true } })).toBe(0);
  });

  it("a time in the future, a long time ago, or a window that has closed is refused and kept", async () => {
    const { asha } = await week();
    const p = await phone("sara");
    clock(mon(9, 6));
    const future = await send([scanItem(p, asha, { madeAt: mon(9, 20).toISOString() })]);
    expect(future.body.results[0]).toMatchObject({ status: 422, code: "made_in_future" });
    const old = await send([scanItem(p, asha, { madeAt: new Date(2026, 8, 1, 9, 5).toISOString() })]);
    expect(old.body.results[0]).toMatchObject({ status: 422, code: "too_old" });
    const unread = await send([scanItem(p, asha, { madeAt: "yesterday" })]);
    expect(unread.body.results[0]).toMatchObject({ status: 422, code: "bad_made_at" });
    clock(mon(11, 0));
    const closed = await send([scanItem(p, asha, { madeAt: mon(10, 30).toISOString() })], mon(11, 0));
    expect(closed.body.results[0]).toMatchObject({ status: 422, code: "scan_closed" });
    expect(await prisma.studentAttendance.count({ where: { present: true } })).toBe(0);
    expect(await prisma.queuedItem.count({ where: { applied: false } })).toBe(4);
  });

  it("an item sent more than 48 hours after the class ended is refused", async () => {
    const { asha } = await week();
    const p = await phone("sara");
    const sent = new Date(2026, 8, 23, 10, 51);
    clock(sent);
    const res = await send([markItem(p, asha.id, true, { madeAt: mon(9, 40).toISOString() })], sent);
    expect(res.body.results[0]).toMatchObject({ status: 422, outcome: "refused" });
    expect(res.body.results[0].message).toMatch(/48 hours/);
    expect(await prisma.studentAttendance.count({ where: { present: true } })).toBe(0);
  });

  it("a forged card is refused as online, kept, and says nothing about the student", async () => {
    const { asha } = await week();
    const p = await phone("sara");
    clock(mon(9, 6));
    const real = code(asha);
    const forged = `${real.slice(0, -3)}${real.endsWith("AAA") ? "BBB" : "AAA"}`;
    const item = sign(p.key, { itemId: "item-forged-1", kind: "attendance.scan", userId: p.userId, deviceId: DEVICE, madeAt: mon(9, 5).toISOString(), payload: JSON.stringify({ ...P1, code: forged }) });
    const res = await send([item]);
    expect(res.body.results[0]).toMatchObject({ outcome: "refused", code: "forged" });
    expect(JSON.stringify(res.body)).not.toMatch(/Asha/);
    expect(await prisma.auditLog.count({ where: { action: "class_attendance.wrong_code" } })).toBe(1);
    expect(await prisma.queuedItem.count({ where: { applied: false } })).toBe(1);
  });

  it("a mark changed on the server since is not applied, and kept", async () => {
    const { sara, asha } = await week();
    const sheet = await openSheet(sara.id, P1, mon(9, 2));
    await setMark(sara.id, sheet.id, asha.id, true, mon(9, 30));
    const p = await phone("sara");
    clock(mon(11, 0));
    const res = await send([markItem(p, asha.id, false, { madeAt: mon(9, 20).toISOString() })], mon(11, 0));
    expect(res.body.results[0]).toMatchObject({ status: 409, outcome: "refused", message: `Not applied: changed by ${sara.name} at 09:30` });
    expect((await markedOf(sheet.id, asha.id)).present).toBe(true);
  });

  it("garbage is refused before anything is read", async () => {
    await week();
    clock(mon(9, 6));
    expect((await request(app).post("/api/queue/send").send({})).status).toBe(422);
    expect((await request(app).post("/api/queue/send").send({ items: [] })).status).toBe(422);
    expect((await request(app).post("/api/queue/send").send({ items: [{ itemId: "x" }] })).status).toBe(422);
  });
});

describe("limits and what is kept", () => {
  it("many items that are not accepted slow the address down", async () => {
    const { asha } = await week();
    const p = await phone("sara");
    clock(mon(9, 6));
    const bad = Array.from({ length: 20 }, () => ({ ...scanItem(p, asha), sig: "A".repeat(43) }));
    expect((await send(bad)).status).toBe(200);
    expect((await send([scanItem(p, asha)])).status).toBe(429);
    expect(await prisma.studentAttendance.count({ where: { present: true } })).toBe(0);
  });

  it("one phone may only send so often", async () => {
    const { asha } = await week();
    const p = await phone("sara");
    clock(mon(9, 6));
    let last = 200;
    for (let i = 0; i < 31; i++) {
      last = (await request(app).post("/api/queue/send").set("X-Device-Id", p.deviceId).set("X-Sent-At", mon(9, 6).toISOString()).send({ items: [scanItem(p, asha)] })).status;
    }
    expect(last).toBe(429);
  });

  it("everything sent is kept for good, even the refused, and the 7-day cleanup does not touch it", async () => {
    const { asha } = await week();
    const p = await phone("rohan");
    clock(mon(9, 6));
    await send([scanItem(p, asha)]);
    expect(await prisma.queuedItem.count()).toBe(1);
    await purgeIdempotent(new Date(2027, 0, 1));
    expect(await prisma.queuedItem.count()).toBe(1);
  });

  it("the mark key, the signature and the card code are never in the log", async () => {
    const { asha } = await week();
    const p = await phone("sara");
    clock(mon(9, 6));
    resetLogForTests();
    const item = scanItem(p, asha);
    await send([item]);
    const logged = JSON.stringify(recent());
    for (const secret of [p.key, item.sig, item.payload, item.deviceId, code(asha)]) expect(logged).not.toContain(secret);
  });
});
