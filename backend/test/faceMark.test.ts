import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";

// The face key comes from the environment in tests: the key file is never touched.
process.env.FACE_KEY = Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("base64");

import { authed, loginToken, resetDomain, prisma, teacherFields } from "./helpers.js";
import { account, mon, publishSmallWeek } from "./weekFixture.js";
import { createApp } from "../src/http/server.js";
import { resetFaceKeyCache } from "../src/auth/faceKey.js";
import { packTemplates, patchSettings, seal } from "../src/services/face.js";
import { loginContext } from "../src/services/faceLogin.js";
import { markByFace, resetFaceMarkLimits } from "../src/services/faceMark.js";
import { dayView, scan } from "../src/services/attendance.js";
import { issueQr } from "../src/services/qr.js";
import { recent, resetLogForTests } from "../src/log/logger.js";

const app = createApp();
const MODEL = "auraface-v1";

// ---- Synthetic faces, as in faceLogin.test.ts: unit vectors in 512 numbers. ----
function person(seed: number): Float32Array {
  let s = seed * 2654435761 + 1;
  const v = new Float32Array(512);
  for (let i = 0; i < 512; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    v[i] = s / 2 ** 32 - 0.5;
  }
  return unit(v);
}
function unit(v: Float32Array): Float32Array {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n);
  return v.map((x) => x / n) as Float32Array;
}
function frame(base: Float32Array, k: number, wobble = 0.25): Float32Array {
  const noise = person(1000 + k);
  return unit(base.map((x, i) => x + wobble * noise[i]) as Float32Array);
}
const b64 = (v: Float32Array) => Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString("base64");
/** What the desk sends: two reads of the face inside the box. */
const look = (base: Float32Array, n = 2) => ({ modelVersion: MODEL, dtype: "f32" as const, templates: Array.from({ length: n }, (_, k) => b64(frame(base, 10 + k))) });

/** A stored sign-in face for an account, as registering would leave it. */
async function giveFace(userId: string, base: Float32Array) {
  const vectors = [0, 1, 2, 3].map((k) => frame(base, k));
  await prisma.faceLogin.create({
    data: { userId, modelVersion: MODEL, templates: seal(packTemplates(vectors), loginContext(userId, MODEL)), templateCount: 4, quality: 0.9 },
  });
}

let desk: string;
beforeEach(async () => {
  await resetDomain();
  resetFaceKeyCache();
  resetFaceMarkLimits();
  await patchSettings({});
  await publishSmallWeek();
  desk = (await prisma.user.findFirstOrThrow({ where: { username: "dev" } })).id;
});

describe("marking a teacher in by face at the desk", () => {
  it("marks the teacher whose face it is, by face, once a day", async () => {
    const sara = await account("sara", "teacher", "SARA");
    const rohan = await account("rohan", "teacher", "ROHAN");
    await giveFace(sara.id, person(1));
    await giveFace(rohan.id, person(2));

    const r = await markByFace(look(person(1)), desk, mon(9, 5));
    expect(r).toMatchObject({ outcome: "marked", status: "late", minutesLate: 5, teacher: { key: "ms-sara" } });
    const mark = await prisma.attendanceMark.findFirstOrThrow();
    expect(mark).toMatchObject({ method: "FACE", markedByUserId: desk });
    expect(mark.faceScore).toBeGreaterThan(0.5);

    const again = await markByFace(look(person(1)), desk, mon(9, 30));
    expect(again.outcome).toBe("already");
    const view = await dayView("2026-09-21", mon(9, 30));
    expect(view.teachers.find((t) => t.key === "ms-sara")!.method).toBe("face");
  });

  it("does not mark a face it does not know, and says to show the card", async () => {
    const sara = await account("sara", "teacher", "SARA");
    await giveFace(sara.id, person(1));
    await expect(markByFace(look(person(9)), desk, mon(9, 0))).rejects.toMatchObject({ status: 422, code: "face_unknown", message: "Not recognised. Show your card." });
    expect(await prisma.attendanceMark.count()).toBe(0);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "face_mark_failed" } });
    expect(audit.detail).toMatchObject({ reason: "no_match" });
  });

  it("refuses reads that were copied, not seen: a stored face sent back, or one read sent twice", async () => {
    const sara = await account("sara", "teacher", "SARA");
    await giveFace(sara.id, person(1));
    const stored = { modelVersion: MODEL, dtype: "f32" as const, templates: [b64(frame(person(1), 0)), b64(frame(person(1), 11))] };
    const one = b64(frame(person(1), 10));
    const twice = { modelVersion: MODEL, dtype: "f32" as const, templates: [one, one] };
    for (const input of [stored, twice]) {
      await expect(markByFace(input, desk, mon(9, 0))).rejects.toMatchObject({ code: "face_unknown", message: "Not recognised. Show your card." });
    }
    expect(await prisma.attendanceMark.count()).toBe(0);
    const reasons = (await prisma.auditLog.findMany({ where: { action: "face_mark_failed" } })).map((a) => (a.detail as { reason: string }).reason);
    expect(reasons).toEqual(["copied", "copied"]);
    // Two real reads of the same face still mark.
    expect((await markByFace(look(person(1)), desk, mon(9, 1))).outcome).toBe("marked");
  });

  it("refuses when two people are too close to tell apart", async () => {
    const a = await account("sara", "teacher", "SARA");
    const b = await account("rohan", "teacher", "ROHAN");
    await giveFace(a.id, person(1));
    // Rohan's stored face is a near copy of Sara's: neither beats the other by the margin.
    const twin = [0, 1, 2, 3].map((k) => frame(person(1), 50 + k, 0.1));
    await prisma.faceLogin.create({ data: { userId: b.id, modelVersion: MODEL, templates: seal(packTemplates(twin), loginContext(b.id, MODEL)), templateCount: 4, quality: 0.9 } });
    await expect(markByFace(look(person(1)), desk, mon(9, 0))).rejects.toMatchObject({ code: "face_unknown" });
  });

  it("knows staff who are not teachers, so they are never marked as a look-alike teacher", async () => {
    const office = await account("office1", "registrar");
    await giveFace(office.id, person(3));
    await expect(markByFace(look(person(3)), desk, mon(9, 0))).rejects.toMatchObject({ code: "not_a_teacher" });
  });

  it("treats the developer's own face as a test: says who was seen and stores nothing", async () => {
    await giveFace(desk, person(4));
    const before = await prisma.auditLog.count();
    const r = await markByFace(look(person(4)), desk, mon(9, 0));
    expect(r).toMatchObject({ outcome: "test", teacher: { name: expect.any(String) } });
    expect(await prisma.attendanceMark.count()).toBe(0);
    expect(await prisma.auditLog.count()).toBe(before);
  });

  it("skips switched-off accounts and removed faces", async () => {
    const sara = await account("sara", "teacher", "SARA");
    await giveFace(sara.id, person(1));
    await prisma.user.update({ where: { id: sara.id }, data: { isActive: false } });
    await expect(markByFace(look(person(1)), desk, mon(9, 0))).rejects.toMatchObject({ code: "face_unknown" });
    await prisma.user.update({ where: { id: sara.id }, data: { isActive: true } });
    await prisma.faceLogin.updateMany({ data: { revokedAt: new Date() } });
    await expect(markByFace(look(person(1)), desk, mon(9, 0))).rejects.toMatchObject({ code: "face_unknown" });
  });

  it("takes 2 or 3 reads, of the current model only", async () => {
    await expect(markByFace(look(person(1), 1), desk)).rejects.toMatchObject({ status: 422 });
    await expect(markByFace(look(person(1), 4), desk)).rejects.toMatchObject({ status: 422 });
    await expect(markByFace({ ...look(person(1)), modelVersion: "old" }, desk)).rejects.toMatchObject({ status: 422 });
  });

  it("follows the college's choice: card only, face only, or either", async () => {
    const sara = await account("sara", "teacher", "SARA");
    await giveFace(sara.id, person(1));
    const card = await issueQr(sara.id);

    await patchSettings({ deskMarking: "card" });
    await expect(markByFace(look(person(1)), desk, mon(9, 0))).rejects.toMatchObject({ code: "faces_off" });
    await patchSettings({ deskMarking: "face" });
    await expect(scan(card.payload, desk, mon(9, 0))).rejects.toMatchObject({ code: "cards_off" });
    expect((await markByFace(look(person(1)), desk, mon(9, 0))).outcome).toBe("marked");
    expect((await dayView("2026-09-21", mon(9, 1))).deskMarking).toBe("face");
  });

  it("slows down a desk that sends faces non-stop", async () => {
    for (let i = 0; i < 40; i++) await markByFace(look(person(9)), desk).catch(() => null);
    await expect(markByFace(look(person(9)), desk)).rejects.toMatchObject({ status: 429 });
  });
});

describe("over the network", () => {
  async function login(username: string, roleKey: string) {
    const dev = await authed(app);
    const role = await prisma.role.findUniqueOrThrow({ where: { key: roleKey } });
    await dev.post("/api/users").send({ username, name: username, roleId: role.id, password: `${username}12345`, ...(await teacherFields(roleKey, username)) });
    return loginToken(app, username, `${username}12345`);
  }
  const deskToken = () => login("reg", "registrar");

  it("needs the attendance permission, sends back only the name, and keeps the templates out of the log", async () => {
    const sara = await account("sara", "teacher", "SARA");
    await giveFace(sara.id, person(1));
    resetLogForTests();
    const body = look(person(1));

    const t = await deskToken();
    const res = await request(app).post("/api/attendance/face").set("Authorization", `Bearer ${t}`).send(body);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.teacher.name).toBe("Ms. Sara");
    expect(JSON.stringify(res.body)).not.toMatch(/score/i);
    const text = JSON.stringify(recent());
    for (const tpl of body.templates) expect(text.includes(tpl)).toBe(false);

    const teacher = await login("tea", "teacher");
    const refused = await request(app).post("/api/attendance/face").set("Authorization", `Bearer ${teacher}`).send(body);
    expect(refused.status).toBe(403);
  });

  it("lets the desk choose how teachers are marked", async () => {
    const t = await deskToken();
    const res = await request(app).put("/api/attendance/desk-marking").set("Authorization", `Bearer ${t}`).send({ deskMarking: "card" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.deskMarking).toBe("card");
    const bad = await request(app).put("/api/attendance/desk-marking").set("Authorization", `Bearer ${t}`).send({ deskMarking: "eyes" });
    expect(bad.status).toBe(422);
  });
});
