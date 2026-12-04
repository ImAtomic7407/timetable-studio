import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";

// The face key comes from the environment in tests: the key file is never touched.
process.env.FACE_KEY = Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("base64");

import { resetDomain, authed, prisma } from "./helpers.js";
import { createAccount } from "../src/services/accounts.js";
import { account, mon, publishSmallWeek } from "./weekFixture.js";
import { createApp } from "../src/http/server.js";
import { resetFaceKeyCache } from "../src/auth/faceKey.js";
import { hashPassword } from "../src/auth/password.js";
import { issueQr } from "../src/services/qr.js";
import { localDate, markArrival, markByHand, scan } from "../src/services/attendance.js";
import { deactivateUser } from "../src/services/users.js";
import { markTeacherLeft } from "../src/services/teachers.js";
import { patchSettings, sweepOrphans, unseal, unpackTemplates, sealContext } from "../src/services/face.js";
import { putEnrolment } from "../src/services/faceEnrolments.js";
import { deviceForToken, registerDevice } from "../src/services/faceDevices.js";
import { sightings, sync } from "../src/services/faceSync.js";
import { topicsFor } from "../src/services/live.js";

const app = createApp();
const DAY = 24 * 60 * 60 * 1000;

/** A unit-free face fingerprint: 128 numbers, mostly zero. */
function vector(parts: Record<number, number>): Float32Array {
  const v = new Float32Array(128);
  for (const [i, x] of Object.entries(parts)) v[Number(i)] = x;
  return v;
}
const b64 = (v: Float32Array) => Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString("base64");
const axis = (i: number) => vector({ [i]: 1 });
/** Close to axis 0 (cosine 0.45): a look-alike, not the same person. */
const nearAxis0 = vector({ 0: 0.45, 1: Math.sqrt(1 - 0.45 * 0.45) });

const enrol = (templates: Float32Array[]) => ({
  modelVersion: "m1",
  dtype: "f32" as const,
  templates: templates.map(b64),
  quality: 0.9,
  noticeVersion: "v1",
});

let devId: string;
async function kiosk(name = "Front gate") {
  return registerDevice(name, devId);
}
/** Three teachers on the published week, each with an account (Meena has none). */
async function staff() {
  await publishSmallWeek();
  const sara = await account("sara", "teacher", "SARA");
  const rohan = await account("rohan", "teacher", "ROHAN");
  const meena = await prisma.teacher.upsert({ where: { employeeCode: "MEENA" }, create: { employeeCode: "MEENA", name: "Meena" }, update: {} });
  return { sara: sara.teacherId!, saraUser: sara.id, rohan: rohan.teacherId!, rohanUser: rohan.id, meena: meena.id };
}
/** What a camera makes of one face over three frames: close to it, never an exact copy. */
const frames = (face: Float32Array) => [100, 101, 102].map((i) => {
  const v = Float32Array.from(face);
  v[i] = 0.3;
  return v;
});
/** One sighting as a kiosk sends it: the fingerprints it made and its live-person result. */
const sighting = (face: Float32Array, at: Date, extra: Partial<{ liveness: number | null; probes: string[]; clockFromKiosk: boolean }> = {}) => ({
  id: globalThis.crypto.randomUUID(),
  at,
  modelVersion: "m1",
  dtype: "f32" as const,
  probes: frames(face).map(b64),
  liveness: 0.9,
  ...extra,
});

beforeAll(() => {
  resetFaceKeyCache();
});

beforeEach(async () => {
  await resetDomain();
  devId = (await prisma.user.findUniqueOrThrow({ where: { username: "dev" } })).id;
});

describe("registering a face", () => {
  it("registers, replaces and removes a face; stored fingerprints are sealed; consent is only ever added to", async () => {
    const t = await staff();
    const { token } = await kiosk();
    const dev = await authed(app);

    const first = await dev.put(`/api/face/enrolments/teacher/${t.sara}`).set("X-Face-Device", token).send(enrol([axis(0)]));
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ teacherId: t.sara, templateCount: 1, replaced: false, lookAlike: null });

    const row = await prisma.faceEnrolment.findFirstOrThrow({ where: { subjectId: t.sara } });
    const plain = Buffer.from(axis(0).buffer);
    expect(Buffer.from(row.templates).includes(plain)).toBe(false);
    const opened = unpackTemplates(unseal(row.templates, sealContext("TEACHER", t.sara, "m1")));
    expect(opened[0][0]).toBeCloseTo(1, 3);
    // A sealed blob does not open as another teacher's.
    expect(() => unseal(row.templates, sealContext("TEACHER", t.rohan, "m1"))).toThrow();

    const again = await dev.put(`/api/face/enrolments/teacher/${t.sara}`).set("X-Face-Device", token).send(enrol([axis(0), vector({ 0: 0.99, 5: 0.14 })]));
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ templateCount: 2, replaced: true });
    const replaced = await prisma.faceEnrolment.findMany({ where: { subjectId: t.sara } });
    expect(replaced).toHaveLength(1);
    expect(replaced[0].seq).toBeGreaterThan(row.seq);

    const off = await dev.delete(`/api/face/enrolments/teacher/${t.sara}?why=withdrawn`);
    expect(off.status).toBe(200);
    expect(off.body).toEqual({ teacherId: t.sara, revoked: 1 });
    const gone = await prisma.faceEnrolment.findFirstOrThrow({ where: { subjectId: t.sara } });
    expect(gone).toMatchObject({ templateCount: 0, revokedWhy: "withdrawn" });
    expect(gone.templates.length).toBe(0);

    const consent = await prisma.faceConsent.findMany({ where: { subjectId: t.sara }, orderBy: { at: "asc" } });
    expect(consent.map((c) => c.action)).toEqual(["given", "given", "withdrawn"]);

    // The audit says who and what, never the fingerprints.
    const audit = await prisma.auditLog.findMany({ where: { action: { startsWith: "face." } } });
    expect(audit.map((a) => a.action).sort()).toEqual(["face.device_add", "face.enrol", "face.enrol", "face.revoke"]);
    const written = JSON.stringify(audit);
    expect(written).not.toContain(b64(axis(0)));
    expect(written).not.toContain(token);

    const status = await dev.get("/api/face/status");
    expect(status.status).toBe(200);
    expect(status.body.teachers.find((r: { teacherId: string }) => r.teacherId === t.sara).state).toBe("not_enrolled");
  });

  it("refuses a face too close to another teacher's, and marks a look-alike on both", async () => {
    const t = await staff();
    const { token } = await kiosk();
    const dev = await authed(app);
    const put = (id: string, v: Float32Array) => dev.put(`/api/face/enrolments/teacher/${id}`).set("X-Face-Device", token).send(enrol([v]));

    expect((await put(t.sara, axis(0))).status).toBe(200);
    const saraSeq = (await prisma.faceEnrolment.findFirstOrThrow({ where: { subjectId: t.sara } })).seq;

    const same = await put(t.rohan, axis(0));
    expect(same.status).toBe(409);
    expect(same.body.error.code).toBe("face_too_close");
    expect(same.body.error.details).toMatchObject({ teacherId: t.sara, name: "Ms. Sara" });
    expect(await prisma.faceEnrolment.count({ where: { subjectId: t.rohan } })).toBe(0);

    const close = await put(t.meena, nearAxis0);
    expect(close.status).toBe(200);
    expect(close.body.lookAlike).toBeTruthy();
    const [sara, meena] = await Promise.all([
      prisma.faceEnrolment.findFirstOrThrow({ where: { subjectId: t.sara } }),
      prisma.faceEnrolment.findFirstOrThrow({ where: { subjectId: t.meena } }),
    ]);
    expect(meena.lookAlikeOf).toBe(sara.id);
    expect(sara.lookAlikeOf).toBe(meena.id);
    // Sara's row changed, so kiosks must fetch it again.
    expect(sara.seq).toBeGreaterThan(saraSeq);

    // Someone far from both is neither refused nor flagged.
    expect((await put(t.rohan, axis(9))).body.lookAlike).toBeNull();
  });

  it("refuses a switched-off account, an unknown teacher and bad fingerprints", async () => {
    const t = await staff();
    const { device } = await kiosk();
    await prisma.user.update({ where: { id: t.rohanUser }, data: { isActive: false } });
    await expect(putEnrolment(t.rohan, enrol([axis(0)]), { userId: devId, deviceId: device.id })).rejects.toMatchObject({ status: 422 });
    await expect(putEnrolment("nobody", enrol([axis(0)]), { userId: devId, deviceId: device.id })).rejects.toMatchObject({ status: 404 });
    const short = { ...enrol([axis(0)]), templates: [Buffer.alloc(100).toString("base64")] };
    await expect(putEnrolment(t.sara, short, { userId: devId, deviceId: device.id })).rejects.toMatchObject({ status: 422 });
    const zero = enrol([vector({})]);
    await expect(putEnrolment(t.sara, zero, { userId: devId, deviceId: device.id })).rejects.toMatchObject({ status: 422 });
  });
});

describe("who may do what", () => {
  it("needs a session with face.enrol AND a kiosk token to register; only the developer manages kiosks and settings", async () => {
    const t = await staff();
    const { token } = await kiosk();
    const role = await prisma.role.findUniqueOrThrow({ where: { key: "registrar" } });
    await createAccount({ username: "office", name: "Office", passwordHash: await hashPassword("office12345"), roleId: role.id, owner: { kind: "STAFF" } }, { id: true });
    await prisma.user.update({ where: { id: t.saraUser }, data: { passwordHash: await hashPassword("sara12345") } });
    const office = await authed(app, "office", "office12345");
    const teacher = await authed(app, "sara", "sara12345");
    const dev = await authed(app);
    const body = enrol([axis(0)]);

    expect((await office.put(`/api/face/enrolments/teacher/${t.sara}`).send(body)).status).toBe(401);
    expect((await office.put(`/api/face/enrolments/teacher/${t.sara}`).set("X-Face-Device", office.token).send(body)).status).toBe(401);
    expect((await teacher.put(`/api/face/enrolments/teacher/${t.sara}`).set("X-Face-Device", token).send(body)).status).toBe(403);
    expect((await office.put(`/api/face/enrolments/teacher/${t.sara}`).set("X-Face-Device", token).send(body)).status).toBe(200);
    expect((await office.get("/api/face/status")).status).toBe(200);
    expect((await office.get("/api/face/accuracy?days=7")).status).toBe(200);

    expect((await office.post("/api/face/devices").send({ name: "Back gate" })).status).toBe(403);
    expect((await office.patch("/api/face/settings").send({ similarity: 0.5 })).status).toBe(403);

    const added = await dev.post("/api/face/devices").send({ name: "Back gate" });
    expect(added.status).toBe(201);
    expect(typeof added.body.token).toBe("string");
    expect(await prisma.faceDevice.count({ where: { tokenHash: added.body.token } })).toBe(0);
    expect((await dev.patch("/api/face/settings").send({ similarity: 0.5 })).body.similarity).toBe(0.5);
    expect((await dev.patch("/api/face/settings").send({ similarity: 2 })).status).toBe(422);
    expect((await dev.patch("/api/face/settings").send({ colour: "red" })).status).toBe(422);
    expect((await dev.delete(`/api/face/devices/${added.body.device.id}`)).status).toBe(200);
    expect((await dev.delete("/api/face/devices/nope")).status).toBe(404);
  });

  it("kiosk routes take only a kiosk token, and staff routes never take one", async () => {
    const { device, token } = await kiosk();
    const dev = await authed(app);
    const asKiosk = (r: request.Test, tk = token) => r.set("Authorization", `Bearer ${tk}`);

    expect((await asKiosk(request(app).get("/api/face/sync"))).status).toBe(200);
    expect((await request(app).get("/api/face/sync")).status).toBe(401);
    expect((await asKiosk(request(app).get("/api/face/sync"), dev.token)).status).toBe(401);
    expect((await asKiosk(request(app).get("/api/face/status"))).status).toBe(401);

    await dev.delete(`/api/face/devices/${device.id}`);
    expect((await asKiosk(request(app).get("/api/face/sync"))).status).toBe(401);
    expect((await asKiosk(request(app).post("/api/face/sightings")).send({ sightings: [] })).status).toBe(401);
  });

  it("tells open pages about face and attendance after a face write", () => {
    expect(topicsFor("/api/face/sightings")).toEqual(["face", "attendance"]);
    expect(topicsFor("/api/face/enrolments/teacher/x")).toEqual(["face", "attendance"]);
  });
});

describe("keeping kiosks in step", () => {
  it("gives a kiosk the time and the settings, never anyone's fingerprints", async () => {
    const t = await staff();
    const { token } = await kiosk();
    let device = await deviceForToken(token);
    const who = { userId: devId, deviceId: device.id };
    await putEnrolment(t.sara, enrol([axis(0)]), who);
    await putEnrolment(t.rohan, enrol([axis(1)]), who);

    const out = await sync(device, "m1");
    expect(Object.keys(out).sort()).toEqual(["serverNow", "settings"]);
    expect(out.settings.livenessRequired).toBe(true);
    device = await deviceForToken(token);
    expect(device.modelVersion).toBe("m1");

    const http = await request(app).get("/api/face/sync?model=m1").set("Authorization", `Bearer ${token}`);
    expect(http.status).toBe(200);
    expect(Object.keys(http.body).sort()).toEqual(["serverNow", "settings"]);
    expect(JSON.stringify(http.body)).not.toContain(b64(axis(0)));
  });
});

describe("marking from a sighting", () => {
  it("marks once over HTTP, repeats change nothing, and a cleared mark is not brought back", async () => {
    const t = await staff();
    const { token } = await kiosk();
    const device = await deviceForToken(token);
    await putEnrolment(t.sara, enrol([axis(0)]), { userId: devId, deviceId: device.id });
    const asKiosk = (r: request.Test) => r.set("Authorization", `Bearer ${token}`);
    expect((await asKiosk(request(app).get("/api/face/sync?model=m1"))).status).toBe(200);

    const one = { ...sighting(axis(0), new Date()), at: new Date().toISOString() };
    const first = await asKiosk(request(app).post("/api/face/sightings")).send({ sightings: [one] });
    expect(first.status).toBe(200);
    expect(first.body.marked).toBe(1);
    expect(first.body.results[0]).toMatchObject({ result: "marked", timeClamped: false, teacher: { key: "ms-sara" } });
    const mark = await prisma.attendanceMark.findFirstOrThrow();
    expect(mark).toMatchObject({ method: "FACE", deviceId: device.id, faceScore: 0.96, timeFromKiosk: false });
    // The server's own decision is what is kept, never a number the kiosk sent.
    expect(await prisma.faceSighting.findUniqueOrThrow({ where: { id: one.id } })).toMatchObject({ subjectId: t.sara, teacherId: t.sara, result: "marked" });

    const repeat = await asKiosk(request(app).post("/api/face/sightings")).send({ sightings: [one] });
    expect(repeat.body.results[0]).toMatchObject({ result: "marked", repeat: true });
    const second = { ...sighting(axis(0), new Date()), at: new Date().toISOString() };
    expect((await asKiosk(request(app).post("/api/face/sightings")).send({ sightings: [second] })).body.results[0].result).toBe("already");
    expect(await prisma.attendanceMark.count()).toBe(1);

    // The registrar clears the mark; the kiosk sends the first sighting again.
    await markByHand({ teacherKey: "ms-sara", date: localDate(new Date()), status: "not_in" }, devId);
    expect(await prisma.attendanceMark.count()).toBe(0);
    const late = await asKiosk(request(app).post("/api/face/sightings")).send({ sightings: [one] });
    expect(late.body.results[0].repeat).toBe(true);
    expect(await prisma.attendanceMark.count()).toBe(0);

    const bad = await asKiosk(request(app).post("/api/face/sightings")).send({ sightings: [{ ...one, id: "not-a-uuid" }] });
    expect(bad.status).toBe(422);
    const tooMany = Array.from({ length: 11 }, () => ({ ...sighting(axis(0), new Date()), at: new Date().toISOString() }));
    expect((await asKiosk(request(app).post("/api/face/sightings")).send({ sightings: tooMany })).status).toBe(422);
  });

  it("believes a time only between the kiosk's last sync and now", async () => {
    const t = await staff();
    const { token } = await kiosk();
    const who = { userId: devId, deviceId: (await deviceForToken(token)).id };
    await putEnrolment(t.sara, enrol([axis(0)]), who);
    await putEnrolment(t.rohan, enrol([axis(1)]), who);
    await putEnrolment(t.meena, enrol([axis(2)]), who);
    await sync(await deviceForToken(token), "m1", mon(8, 0));
    const device = await deviceForToken(token, mon(8, 0));

    const out = await sightings(
      device,
      [
        sighting(axis(0), mon(7, 30)), // before the last sync: arrival time used
        sighting(axis(1), mon(10, 0)), // in the future: arrival time used
        sighting(axis(2), mon(8, 50), { clockFromKiosk: true }), // believed, from the kiosk's own clock
      ],
      mon(9, 20),
    );
    expect(out.results[0]).toMatchObject({ result: "marked", timeClamped: true, status: "late", minutesLate: 20 });
    expect(out.results[1]).toMatchObject({ result: "marked", timeClamped: true, minutesLate: 20 });
    expect(out.results[2]).toMatchObject({ result: "marked", timeClamped: false, status: "on_time" });
    const meena = await prisma.attendanceMark.findFirstOrThrow({ where: { teacherKey: "ms-meena" } });
    expect(meena.timeFromKiosk).toBe(true);
  });

  it("decides who it is itself, and refuses anything that is not a live, known face", async () => {
    const t = await staff();
    const { token } = await kiosk();
    const who = { userId: devId, deviceId: (await deviceForToken(token)).id };
    await putEnrolment(t.sara, enrol([axis(0)]), who);
    await putEnrolment(t.rohan, enrol([axis(1)]), who);
    await putEnrolment(t.meena, enrol([axis(2)]), who);
    await sync(await deviceForToken(token), "m1", mon(8, 0));
    const device = await deviceForToken(token, mon(8, 0));

    // A kiosk naming a teacher counts for nothing: the face decides. Rohan's face, "Sara" named.
    const named = await request(app).post("/api/face/sightings").set("Authorization", `Bearer ${token}`)
      .send({ sightings: [{ ...sighting(axis(1), new Date()), at: new Date().toISOString(), teacherId: t.sara, score: 0.99 }] });
    expect(named.body.results[0]).toMatchObject({ result: "marked", teacher: { name: expect.stringContaining("Rohan") } });
    expect(await prisma.attendanceMark.count({ where: { teacherKey: "ms-sara" } })).toBe(0);

    const at = mon(8, 40);
    const out = await sightings(
      device,
      [
        sighting(axis(0), at, { liveness: null }), // no live-person check
        sighting(axis(0), at, { liveness: 0.2 }), // the check said: a photo or a screen
        sighting(axis(0), at, { probes: [b64(axis(0)), ...frames(axis(0)).slice(1).map(b64)] }), // a stored fingerprint sent back
        sighting(axis(0), at, { probes: [b64(frames(axis(0))[0]), b64(frames(axis(0))[0]), b64(frames(axis(0))[0])] }), // one frame, repeated
        sighting(axis(9), at), // nobody registered
        sighting(vector({ 0: 1, 2: 1 }), at), // between Sara and Meena: not sure enough
      ],
      mon(9, 0),
    );
    expect(out.results.map((r) => r.reason)).toEqual(["not_live", "not_live", "not_live", "not_live", "not_recognised", "not_recognised"]);
    expect(out.marked).toBe(0);
    expect(await prisma.attendanceMark.count({ where: { teacherKey: "ms-sara" } })).toBe(0);
  });

  it("no longer knows a face that was taken away, and the live check can be switched off", async () => {
    const t = await staff();
    const { token } = await kiosk();
    const who = { userId: devId, deviceId: (await deviceForToken(token)).id };
    await putEnrolment(t.sara, enrol([axis(0)]), who);
    await putEnrolment(t.rohan, enrol([axis(1)]), who);
    await putEnrolment(t.meena, enrol([axis(2)]), who);
    await sync(await deviceForToken(token), "m1", mon(8, 0));
    const device = await deviceForToken(token, mon(8, 0));

    await deactivateUser(t.rohanUser, devId);
    await markTeacherLeft(t.meena, { leftOn: "2026-09-20" });
    expect(await prisma.faceEnrolment.findFirst({ where: { subjectId: t.rohan } })).toMatchObject({ revokedWhy: "account off", templateCount: 0 });
    expect(await prisma.faceEnrolment.findFirst({ where: { subjectId: t.meena } })).toMatchObject({ revokedWhy: "left", templateCount: 0 });

    const gone = await sightings(device, [sighting(axis(1), mon(8, 42)), sighting(axis(2), mon(8, 43))], mon(9, 0));
    expect(gone.results.map((r) => r.reason)).toEqual(["not_recognised", "not_recognised"]);
    expect(await prisma.faceSighting.count({ where: { result: { startsWith: "refused:" } } })).toBe(2);

    await patchSettings({ livenessRequired: false }, devId);
    const off = await sightings(device, [sighting(axis(0), mon(8, 44), { liveness: null })], mon(9, 0));
    expect(off.results[0].result).toBe("marked");
  });

  it("sweeps up faces the hooks missed", async () => {
    const t = await staff();
    const { device } = await kiosk();
    await putEnrolment(t.sara, enrol([axis(0)]), { userId: devId, deviceId: device.id });
    await putEnrolment(t.rohan, enrol([axis(1)]), { userId: devId, deviceId: device.id });
    await putEnrolment(t.meena, enrol([axis(2)]), { userId: devId, deviceId: device.id });
    // Marked as left straight in the database, so no hook took her face away.
    await prisma.teacher.update({ where: { id: t.meena }, data: { status: "LEFT", leftOn: new Date("2026-09-30") } });
    await prisma.user.update({ where: { id: t.rohanUser }, data: { isActive: false } });

    expect(await sweepOrphans()).toEqual({ revoked: 2, pruned: 0 });
    const rows = await prisma.faceEnrolment.findMany({ orderBy: { subjectId: "asc" } });
    expect(Object.fromEntries(rows.map((r) => [r.subjectId, r.revokedWhy]))).toEqual({
      [t.sara]: null,
      [t.rohan]: "account off",
      [t.meena]: "left",
    });
    expect(await sweepOrphans()).toEqual({ revoked: 0, pruned: 0 });
  });
});

describe("cards and arrivals after the change", () => {
  it("a card still marks, and a switched-off account is refused on both ways in", async () => {
    await publishSmallWeek();
    const sara = await account("sara", "teacher", "SARA");
    const card = await issueQr(sara.id);
    expect(await scan(card.payload, undefined, mon(8, 55))).toMatchObject({ outcome: "marked", status: "on_time" });

    const rohan = await account("rohan", "teacher", "ROHAN");
    const rohanCard = await issueQr(rohan.id);
    await prisma.user.update({ where: { id: rohan.id }, data: { isActive: false } });
    await expect(scan(rohanCard.payload, undefined, mon(9, 0))).rejects.toMatchObject({ code: "account_off" });
    await expect(
      markArrival({ id: rohan.teacherId!, key: "mr-rohan", name: "Mr. Rohan", person: "Rohan", accountActive: false }, mon(9, 0), "FACE", {}),
    ).rejects.toMatchObject({ code: "account_off" });
    expect(await prisma.attendanceMark.count()).toBe(1);
  });
});
