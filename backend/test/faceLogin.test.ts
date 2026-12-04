import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { generateKeyPairSync, sign as cryptoSign, type KeyObject } from "node:crypto";

// The face key comes from the environment in tests: the key file is never touched.
process.env.FACE_KEY = Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("base64");

import { resetDomain, prisma, skipPasswordChange } from "./helpers.js";
import { account } from "./weekFixture.js";
import { createApp } from "../src/http/server.js";
import { resetFaceKeyCache } from "../src/auth/faceKey.js";
import { hashPassword } from "../src/auth/password.js";
import { patchSettings } from "../src/services/face.js";
import { issueChallenge, resetChallenges, signedMessage } from "../src/services/faceLogin.js";
import { faceLogin } from "../src/services/faceLogin.js";
import { decide, faceSigninBlock, scoreProbes, sweepFaceLogins } from "../src/services/faceLoginCore.js";
import { deactivateUser, resetPassword } from "../src/services/users.js";
import { resetFaceLoginAttempts } from "../src/http/routes/auth.js";
import { recent, resetLogForTests } from "../src/log/logger.js";

const app = createApp();
const PASSWORD = "Fresh-pass-9";
const MODEL = "auraface-v1";

// ---- Synthetic faces: unit vectors in 512 numbers. Two independent ones are about 0 apart. ----

/** A repeatable pseudo-random unit vector for a seed. */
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
/** The same person on another frame: the face plus a little of something else (cosine about 0.97). */
function frame(base: Float32Array, k: number, wobble = 0.25): Float32Array {
  const noise = person(1000 + k);
  return unit(base.map((x, i) => x + wobble * noise[i]) as Float32Array);
}
const b64 = (v: Float32Array) => Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString("base64");
/** `n` frames of a person; sign-in tries use other frames (from 10 on) than the ones registered. */
const probesOf = (base: Float32Array, n = 3, from = 10) => Array.from({ length: n }, (_, k) => b64(frame(base, from + k)));

type Browser = { privateKey: KeyObject; publicKey: string; deviceId?: string };
function newBrowser(): Browser {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  return { privateKey, publicKey: publicKey.export({ format: "der", type: "spki" }).toString("base64") };
}
const signFor = (b: Browser, nonce: string, deviceId: string, templates: string[]) =>
  cryptoSign("sha256", signedMessage(nonce, deviceId, templates), { key: b.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64");

/** A teacher-like account with a real, non-default password. */
async function staffer(username: string, roleKey = "teacher") {
  const u = await account(username, roleKey, username.toUpperCase());
  await prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(PASSWORD) } });
  return u;
}
async function tokenOf(username: string, password = PASSWORD) {
  const r = await request(app).post("/api/auth/login").send({ username, password });
  expect(r.status).toBe(200);
  await skipPasswordChange(username);
  return r.body.token as string;
}
const withToken = (t: string) => ({
  get: (u: string) => request(app).get(u).set("Authorization", `Bearer ${t}`),
  put: (u: string) => request(app).put(u).set("Authorization", `Bearer ${t}`),
  post: (u: string) => request(app).post(u).set("Authorization", `Bearer ${t}`),
  delete: (u: string) => request(app).delete(u).set("Authorization", `Bearer ${t}`),
});

const registerBody = (b: Browser, base: Float32Array, extra: Record<string, unknown> = {}) => ({
  password: PASSWORD,
  modelVersion: MODEL,
  dtype: "f32",
  templates: probesOf(base, 4, 0),
  quality: 0.9,
  noticeVersion: "v1",
  consent: true,
  deviceLabel: "Office PC",
  publicKey: b.publicKey,
  ...extra,
});

/** Register `base` for `username` on browser `b`; returns the device id. */
async function register(username: string, b: Browser, base: Float32Array, extra: Record<string, unknown> = {}) {
  const t = await tokenOf(username);
  const res = await withToken(t).put("/api/auth/me/face").send(registerBody(b, base, extra));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  b.deviceId = res.body.deviceId;
  return res.body.deviceId as string;
}

/** One sign-in over HTTP: fresh challenge, signed by each browser given. */
async function tryFace(browsers: Browser[], base: Float32Array, over: Record<string, unknown> = {}) {
  const c = await request(app).post("/api/auth/face/challenge");
  expect(c.status).toBe(200);
  const templates = probesOf(base, 3);
  const attempts = browsers.map((b) => ({ deviceId: b.deviceId ?? "none", signature: signFor(b, c.body.nonce, b.deviceId ?? "none", templates) }));
  return request(app).post("/api/auth/face-login").send({ nonce: c.body.nonce, modelVersion: MODEL, dtype: "f32", templates, attempts, ...over });
}

beforeEach(async () => {
  await resetDomain();
  resetChallenges();
  resetFaceLoginAttempts();
  resetFaceKeyCache();
  await patchSettings({}); // the settings row, at its defaults
});

describe("scoring", () => {
  it("scores the middle probe, so one blurry or one lucky frame decides nothing", () => {
    const a = person(1);
    const stored = [a];
    const good = [frame(a, 1), frame(a, 2), frame(a, 3)];
    expect(scoreProbes(good, stored)).toBeGreaterThan(0.9);
    const oneBad = [frame(a, 1), frame(a, 2), person(9)];
    expect(scoreProbes(oneBad, stored)).toBeGreaterThan(0.9);
    const oneLucky = [frame(a, 1), person(8), person(9)];
    expect(scoreProbes(oneLucky, stored)).toBeLessThan(0.2);
    expect(scoreProbes([], stored)).toBe(-1);
  });

  it("decides on the threshold and, between people, on the margin", () => {
    expect(decide([{ userId: "a", score: 0.49 }], 0.5, 0.08)).toBeNull();
    expect(decide([{ userId: "a", score: 0.7 }], 0.5, 0.08)?.userId).toBe("a");
    expect(decide([{ userId: "a", score: 0.7 }, { userId: "b", score: 0.65 }], 0.5, 0.08)).toBeNull();
    expect(decide([{ userId: "a", score: 0.7 }, { userId: "b", score: 0.3 }], 0.5, 0.08)?.userId).toBe("a");
  });

  it("keeps students out, needs the permission, and lets administrator roles use it", () => {
    expect(faceSigninBlock({ key: "student" }, ["signin.face"])).toMatch(/staff/);
    expect(faceSigninBlock({ key: "dev" }, ["signin.face", "users.manage"])).toBeNull();
    expect(faceSigninBlock({ key: "dev" }, ["users.manage"])).toMatch(/not switched on/);
    expect(faceSigninBlock({ key: "teacher" }, [])).toMatch(/not switched on/);
    expect(faceSigninBlock({ key: "teacher" }, ["signin.face"])).toBeNull();
  });
});

describe("registering and signing in", () => {
  it("registers a face on a computer, then signs in as that person with method face", async () => {
    const sara = await staffer("sara");
    const b = newBrowser();
    await register("sara", b, person(1));
    const res = await tryFace([b], person(1));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.user.id).toBe(sara.id);
    expect(res.body.permissions).toContain("signin.face");
    const me = await withToken(res.body.token).get("/api/auth/me");
    expect(me.body.method).toBe("face");
    // Sealed at rest: the stored bytes are not the templates.
    const row = await prisma.faceLogin.findFirstOrThrow({ where: { userId: sara.id } });
    expect(row.templateCount).toBe(4);
    expect(Buffer.from(row.templates).includes(Buffer.from(frame(person(1), 0).buffer))).toBe(false);
    const status = await withToken(res.body.token).get("/api/auth/me/face");
    expect(status.body).toMatchObject({ registered: true, blockedBecause: null, defaultPassword: false });
    expect(status.body.devices).toHaveLength(1);
    // Told, and on the record.
    expect(await prisma.notification.count({ where: { userId: sara.id, kind: "faceLogin.registered" } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: "face_login" } })).toBe(1);
  });

  it("refuses the wrong face on the right device, and says nothing about why or how close", async () => {
    await staffer("sara");
    const b = newBrowser();
    await register("sara", b, person(1));
    const wrong = await tryFace([b], person(2));
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.code).toBe("face_refused");
    expect(Object.keys(wrong.body)).toEqual(["error"]);
    expect(JSON.stringify(wrong.body)).not.toMatch(/\d\.\d/);
  });

  it("gives the identical refusal for an unknown, forgotten, locked or badly signed device", async () => {
    await staffer("sara");
    const b = newBrowser();
    const deviceId = await register("sara", b, person(1));

    const unknown = await tryFace([{ ...newBrowser(), deviceId: "nope" }], person(1));
    const stranger = newBrowser();
    stranger.deviceId = deviceId; // the right id, somebody else's key
    const badSig = await tryFace([stranger], person(1));
    const noDevice = await tryFace([{ ...b, deviceId: undefined }], person(1));

    await prisma.faceLoginDevice.update({ where: { id: deviceId }, data: { lockedUntil: new Date(Date.now() + 60_000) } });
    const locked = await tryFace([b], person(1));
    await prisma.faceLoginDevice.update({ where: { id: deviceId }, data: { lockedUntil: null, revokedAt: new Date() } });
    const revoked = await tryFace([b], person(1));

    const all = [unknown, badSig, noDevice, locked, revoked];
    const same = (r: request.Response) => ({ status: r.status, code: r.body.error.code, message: r.body.error.message });
    for (const r of all) expect(same(r)).toEqual(same(unknown));
    expect(unknown.status).toBe(401);
  });

  it("burns a challenge on first use: a replay, or an unknown nonce, is refused", async () => {
    await staffer("sara");
    const b = newBrowser();
    await register("sara", b, person(1));
    const c = await request(app).post("/api/auth/face/challenge");
    const templates = probesOf(person(1), 3);
    const send = () =>
      request(app)
        .post("/api/auth/face-login")
        .send({ nonce: c.body.nonce, modelVersion: MODEL, dtype: "f32", templates, attempts: [{ deviceId: b.deviceId, signature: signFor(b, c.body.nonce, b.deviceId!, templates) }] });
    expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(401);
    const made = issueChallenge();
    expect(made.nonce).not.toBe(c.body.nonce);
    const forged = await request(app)
      .post("/api/auth/face-login")
      .send({ nonce: "not-a-real-nonce-at-all", modelVersion: MODEL, dtype: "f32", templates, attempts: [{ deviceId: b.deviceId, signature: signFor(b, "not-a-real-nonce-at-all", b.deviceId!, templates) }] });
    expect(forged.status).toBe(401);
  });

  it("does not let signed templates be swapped for others", async () => {
    await staffer("sara");
    const b = newBrowser();
    await register("sara", b, person(1));
    const c = await request(app).post("/api/auth/face/challenge");
    const signedFor = probesOf(person(2), 3);
    const sent = probesOf(person(1), 3);
    const res = await request(app)
      .post("/api/auth/face-login")
      .send({ nonce: c.body.nonce, modelVersion: MODEL, dtype: "f32", templates: sent, attempts: [{ deviceId: b.deviceId, signature: signFor(b, c.body.nonce, b.deviceId!, signedFor) }] });
    expect(res.status).toBe(401);
  });

  it("refuses when the frames disagree (one real, two of somebody else)", async () => {
    await staffer("sara");
    const b = newBrowser();
    await register("sara", b, person(1));
    const c = await request(app).post("/api/auth/face/challenge");
    const templates = [b64(frame(person(1), 1)), b64(person(7)), b64(person(8))];
    const res = await request(app)
      .post("/api/auth/face-login")
      .send({ nonce: c.body.nonce, modelVersion: MODEL, dtype: "f32", templates, attempts: [{ deviceId: b.deviceId, signature: signFor(b, c.body.nonce, b.deviceId!, templates) }] });
    expect(res.status).toBe(401);
  });

  it("refuses fingerprints that were copied, not seen: a stored one sent back, or one frame sent three times", async () => {
    await staffer("sara");
    const b = newBrowser();
    await register("sara", b, person(1));
    const send = async (templates: string[]) => {
      const c = await request(app).post("/api/auth/face/challenge");
      return request(app)
        .post("/api/auth/face-login")
        .send({ nonce: c.body.nonce, modelVersion: MODEL, dtype: "f32", templates, attempts: [{ deviceId: b.deviceId, signature: signFor(b, c.body.nonce, b.deviceId!, templates) }] });
    };
    const stored = probesOf(person(1), 4, 0);
    expect((await send([stored[0], ...probesOf(person(1), 2)])).status).toBe(401);
    const one = b64(frame(person(1), 10));
    expect((await send([one, one, one])).status).toBe(401);
    const reasons = (await prisma.auditLog.findMany({ where: { action: "face_login_failed" } })).map((a) => (a.detail as { reason: string }).reason);
    expect(reasons).toEqual(["copied", "copied"]);
    // Real frames of the same face still sign in.
    expect((await send(probesOf(person(1), 3))).status).toBe(200);
  });

  it("on a shared computer holding two people's keys, lets in the one whose face it is", async () => {
    const sara = await staffer("sara");
    const rohan = await staffer("rohan");
    const shared = newBrowser();
    const second = newBrowser();
    await register("sara", shared, person(1));
    await register("rohan", second, person(2));
    const asRohan = await tryFace([shared, second], person(2));
    expect(asRohan.status).toBe(200);
    expect(asRohan.body.user.id).toBe(rohan.id);
    const asSara = await tryFace([shared, second], person(1));
    expect(asSara.body.user.id).toBe(sara.id);
    const stranger = await tryFace([shared, second], person(3));
    expect(stranger.status).toBe(401);
  });

  it("rejects badly shaped templates: wrong length, not a number, too few, too many devices", async () => {
    await staffer("sara");
    const b = newBrowser();
    await register("sara", b, person(1));
    const short = new Float32Array(128).fill(0.1);
    expect((await tryFace([b], person(1), { templates: [b64(short), b64(short), b64(short)] })).status).toBe(422);
    const nan = new Float32Array(512).fill(NaN);
    expect((await tryFace([b], person(1), { templates: [b64(nan), b64(nan), b64(nan)] })).status).toBe(422);
    expect((await tryFace([b], person(1), { templates: probesOf(person(1), 2) })).status).toBe(422);
    const many = Array.from({ length: 9 }, () => ({ deviceId: "x", signature: "AAAAAAAAAA" }));
    const c = await request(app).post("/api/auth/face/challenge");
    const r = await request(app).post("/api/auth/face-login").send({ nonce: c.body.nonce, modelVersion: MODEL, dtype: "f32", templates: probesOf(person(1), 3), attempts: many });
    expect(r.status).toBe(422);
  });
});

describe("who may register", () => {
  it("needs the right password", async () => {
    await staffer("sara");
    const t = await tokenOf("sara");
    const res = await withToken(t).put("/api/auth/me/face").send(registerBody(newBrowser(), person(1), { password: "Wrong-pass-1" }));
    expect(res.status).toBe(422);
    expect(await prisma.faceLogin.count()).toBe(0);
  });

  it("refuses while the password is still the one an administrator handed out", async () => {
    const u = await account("sara", "teacher", "SARA");
    await prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword("sara123") } });
    const t = await tokenOf("sara", "sara123");
    const res = await withToken(t).put("/api/auth/me/face").send(registerBody(newBrowser(), person(1), { password: "sara123" }));
    expect(res.status).toBe(422);
    expect(res.body.error.message).toMatch(/new password/);
    const status = await withToken(t).get("/api/auth/me/face");
    expect(status.body.defaultPassword).toBe(true);
  });

  it("refuses while viewing as someone else", async () => {
    const sara = await staffer("sara");
    const dev = await tokenOf("dev", "dev123");
    const imp = await withToken(dev).post(`/api/auth/impersonate/${sara.id}`);
    expect(imp.status).toBe(200);
    const res = await withToken(imp.body.token).put("/api/auth/me/face").send(registerBody(newBrowser(), person(1)));
    expect(res.status).toBe(403);
  });

  it("lets a developer-role account register a face and sign in with it (the owner's call)", async () => {
    const boss = await staffer("boss", "dev");
    const b = newBrowser();
    await register("boss", b, person(1));
    const res = await tryFace([b], person(1));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.user.id).toBe(boss.id);
    expect(res.body.user.role.key).toBe("dev");
  });

  it("refuses a face already registered to another account, and tells the people who manage accounts", async () => {
    await staffer("sara");
    await staffer("rohan");
    const dev = await prisma.user.findFirstOrThrow({ where: { username: "dev" } });
    await register("sara", newBrowser(), person(1));
    const t = await tokenOf("rohan");
    const res = await withToken(t).put("/api/auth/me/face").send(registerBody(newBrowser(), person(1)));
    expect(res.status).toBe(409);
    expect(res.body.error.message).not.toMatch(/sara/i);
    expect(await prisma.faceLogin.count({ where: { user: { username: "rohan" } } })).toBe(0);
    expect(await prisma.notification.count({ where: { userId: dev.id, kind: "faceLogin.clash" } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: "face_login_register_refused" } })).toBe(1);
  });

  it("allows 10 computers and refuses an 11th", async () => {
    await staffer("sara");
    const t = await tokenOf("sara");
    for (let i = 0; i < 10; i++) {
      // Five registrations an hour is the limit; move the earlier ones back so this test can add ten.
      await prisma.faceLoginConsent.updateMany({ data: { at: new Date(Date.now() - 2 * 60 * 60 * 1000) } });
      const res = await withToken(t).put("/api/auth/me/face").send(registerBody(newBrowser(), person(1)));
      expect(res.status, `${i}: ${JSON.stringify(res.body)}`).toBe(200);
    }
    const res = await withToken(t).put("/api/auth/me/face").send(registerBody(newBrowser(), person(1)));
    expect(res.status).toBe(409);
  });

  it("registering again from the same browser reuses its device", async () => {
    await staffer("sara");
    const b = newBrowser();
    const first = await register("sara", b, person(1));
    const again = await register("sara", b, person(1));
    expect(again).toBe(first);
    expect(await prisma.faceLoginDevice.count()).toBe(1);
  });
});

describe("the developer setting a face for someone", () => {
  /** The scan body: the developer's own password confirms it. */
  const scanBody = (b: Browser, base: Float32Array, extra: Record<string, unknown> = {}) => {
    const { password: _drop, ...rest } = registerBody(b, base);
    return { ...rest, adminPassword: "dev123", ...extra };
  };
  const devToken = () => tokenOf("dev", "dev123");

  /** An office role that manages accounts but is not the developer. */
  async function officeManager(username: string) {
    const role = await prisma.role.upsert({
      where: { key: "office" },
      create: { key: "office", name: "Office", permissions: { create: [{ permissionKey: "users.manage" }, { permissionKey: "signin.face" }] } },
      update: {},
    });
    return staffer(username, role.key);
  }

  it("sets the face on the person's account, tells them and the other managers, and says who did it", async () => {
    const sara = await staffer("sara");
    const boss = await staffer("boss", "dev");
    const dev = await prisma.user.findFirstOrThrow({ where: { username: "dev" } });
    const b = newBrowser();
    const res = await withToken(await devToken()).put(`/api/users/${sara.id}/face`).send(scanBody(b, person(1)));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    b.deviceId = res.body.deviceId;

    const signIn = await tryFace([b], person(1));
    expect(signIn.status, JSON.stringify(signIn.body)).toBe(200);
    expect(signIn.body.user.id).toBe(sara.id);

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "face_login_register", targetId: sara.id } });
    expect(audit.actorUserId).toBe(dev.id);
    const consent = await prisma.faceLoginConsent.findFirstOrThrow({ where: { userId: sara.id, action: "given" } });
    expect(consent.noticeVersion).toBe(`v1;by-admin:${dev.id}`);
    expect(await prisma.notification.count({ where: { userId: sara.id, kind: "faceLogin.registered" } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: boss.id, kind: "faceLogin.registeredByAdmin" } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: dev.id, kind: "faceLogin.registeredByAdmin" } })).toBe(0);
  });

  it("keeps the templates, the key and the password out of the log", async () => {
    resetLogForTests();
    const sara = await staffer("sara");
    const body = scanBody(newBrowser(), person(1));
    const res = await withToken(await devToken()).put(`/api/users/${sara.id}/face`).send(body);
    expect(res.status).toBe(200);
    const text = JSON.stringify(recent());
    expect(text.length).toBeGreaterThan(100);
    for (const secret of [...body.templates, body.publicKey]) expect(text.includes(secret)).toBe(false);
    expect(text.includes('"dev123"')).toBe(false);
  });

  it("needs the developer's password, not the person's", async () => {
    const sara = await staffer("sara");
    const t = await devToken();
    const wrong = await withToken(t).put(`/api/users/${sara.id}/face`).send(scanBody(newBrowser(), person(1), { adminPassword: "nope" }));
    expect(wrong.status).toBe(422);
    expect(await prisma.faceLogin.count()).toBe(0);
    const right = await withToken(t).put(`/api/users/${sara.id}/face`).send(scanBody(newBrowser(), person(1)));
    expect(right.status, JSON.stringify(right.body)).toBe(200);
  });

  it("is for the developer only, not other people who manage accounts", async () => {
    const sara = await staffer("sara");
    await officeManager("office1");
    await staffer("rohan");
    for (const who of ["office1", "rohan"]) {
      const res = await withToken(await tokenOf(who)).put(`/api/users/${sara.id}/face`).send(scanBody(newBrowser(), person(1), { adminPassword: PASSWORD }));
      expect(res.status).toBe(403);
    }
    expect(await prisma.faceLogin.count()).toBe(0);
  });

  it("works on an account that still has its first password", async () => {
    const rohan = await account("rohan", "teacher", "ROHAN");
    await prisma.user.update({ where: { id: rohan.id }, data: { passwordHash: await hashPassword("rohan123") } });
    const res = await withToken(await devToken()).put(`/api/users/${rohan.id}/face`).send(scanBody(newBrowser(), person(1)));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  });

  it("replaces a face the person already has, and their own computer signs in with the new one", async () => {
    const sara = await staffer("sara");
    const mine = newBrowser();
    await register("sara", mine, person(1));
    const res = await withToken(await devToken()).put(`/api/users/${sara.id}/face`).send(scanBody(newBrowser(), person(2)));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await tryFace([mine], person(1))).status).toBe(401);
    expect((await tryFace([mine], person(2))).status).toBe(200);
    const note = await prisma.notification.findFirstOrThrow({ where: { userId: sara.id, title: "Your face was changed" } });
    expect(note.body).toMatch(/developer changed the face/);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "face_login_register", targetId: sara.id, actorUserId: { not: sara.id } } });
    expect(audit.detail).toMatchObject({ replaced: true });
  });

  it("works for staff who manage accounts, but not your own account or a student", async () => {
    const dev = await prisma.user.findFirstOrThrow({ where: { username: "dev" } });
    const office = await officeManager("office1");
    const student = await account("stu1", "student").catch(() => null);
    const t = await devToken();
    expect((await withToken(t).put(`/api/users/${office.id}/face`).send(scanBody(newBrowser(), person(1)))).status).toBe(200);
    expect((await withToken(t).put(`/api/users/${dev.id}/face`).send(scanBody(newBrowser(), person(2)))).status).toBe(403);
    if (student) expect((await withToken(t).put(`/api/users/${student.id}/face`).send(scanBody(newBrowser(), person(3)))).status).toBe(403);
  });

  it("refuses a scan that is the developer's own face", async () => {
    const sara = await staffer("sara");
    const dev = await prisma.user.findFirstOrThrow({ where: { username: "dev" } });
    const original = dev.passwordHash;
    await prisma.user.update({ where: { id: dev.id }, data: { passwordHash: await hashPassword(PASSWORD) } });
    try {
      await register("dev", newBrowser(), person(7));
      const res = await withToken(await tokenOf("dev")).put(`/api/users/${sara.id}/face`).send(scanBody(newBrowser(), person(7), { adminPassword: PASSWORD }));
      expect(res.status).toBe(422);
      expect(await prisma.faceLogin.count({ where: { userId: sara.id } })).toBe(0);
    } finally {
      // The developer account outlives a test's reset, so give it its own password back.
      await prisma.user.update({ where: { id: dev.id }, data: { passwordHash: original } });
    }
  });

  it("sets up a whole staff room from one computer", async () => {
    const shared = newBrowser();
    const t = await devToken();
    for (let i = 0; i < 10; i++) {
      const u = await staffer(`t${i}`);
      const res = await withToken(t).put(`/api/users/${u.id}/face`).send(scanBody(shared, person(20 + i)));
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    }
  });

  it("stops after 60 scans in an hour", async () => {
    const sara = await staffer("sara");
    const dev = await prisma.user.findFirstOrThrow({ where: { username: "dev" } });
    await prisma.auditLog.createMany({
      data: Array.from({ length: 60 }, () => ({ action: "face_login_register", actorUserId: dev.id, targetType: "user", targetId: "x" })),
    });
    const res = await withToken(await devToken()).put(`/api/users/${sara.id}/face`).send(scanBody(newBrowser(), person(1)));
    expect(res.status).toBe(429);
  });
});

describe("taking it away", () => {
  async function ready() {
    const u = await staffer("sara");
    const b = newBrowser();
    await register("sara", b, person(1));
    return { u, b };
  }
  const live = (userId: string) => prisma.faceLoginDevice.count({ where: { userId, revokedAt: null } });

  it("a password reset ends it in the same step", async () => {
    const { u, b } = await ready();
    await resetPassword(u.id);
    expect(await live(u.id)).toBe(0);
    const row = await prisma.faceLogin.findFirstOrThrow({ where: { userId: u.id } });
    expect(row.revokedAt).not.toBeNull();
    expect(row.templateCount).toBe(0);
    expect((await tryFace([b], person(1))).status).toBe(401);
  });

  it("changing your own password ends it", async () => {
    const { u } = await ready();
    const t = await tokenOf("sara");
    const res = await withToken(t).post("/api/auth/me/password").send({ current: PASSWORD, next: "Another-pass-3" });
    expect(res.status).toBe(204);
    expect(await live(u.id)).toBe(0);
  });

  it("switching the account off ends it", async () => {
    const { u, b } = await ready();
    await deactivateUser(u.id);
    expect(await live(u.id)).toBe(0);
    expect((await tryFace([b], person(1))).status).toBe(401);
  });

  it("the person can forget one computer, and the last one takes the face with it", async () => {
    const { u } = await ready();
    const t = await tokenOf("sara");
    const second = newBrowser();
    await register("sara", second, person(1));
    const status = await withToken(t).get("/api/auth/me/face");
    expect(status.body.devices).toHaveLength(2);
    expect((await withToken(t).delete(`/api/auth/me/face/devices/${status.body.devices[0].id}`)).status).toBe(204);
    expect((await withToken(t).get("/api/auth/me/face")).body.registered).toBe(true);
    expect((await withToken(t).delete(`/api/auth/me/face/devices/${status.body.devices[1].id}`)).status).toBe(204);
    expect((await withToken(t).get("/api/auth/me/face")).body.registered).toBe(false);
    expect((await prisma.faceLogin.findFirstOrThrow({ where: { userId: u.id } })).templateCount).toBe(0);
    expect((await withToken(t).delete(`/api/auth/me/face/devices/${status.body.devices[0].id}`)).status).toBe(404);
  });

  it("the person can remove their face, with consent withdrawn on record", async () => {
    const { u } = await ready();
    const t = await tokenOf("sara");
    expect((await withToken(t).delete("/api/auth/me/face")).status).toBe(204);
    expect(await live(u.id)).toBe(0);
    expect(await prisma.faceLoginConsent.count({ where: { userId: u.id, action: "withdrawn" } })).toBe(1);
  });

  it("an administrator can remove it, and the person is told", async () => {
    const { u } = await ready();
    const dev = await tokenOf("dev", "dev123");
    const list = await withToken(dev).get("/api/users/face-login");
    expect(list.status).toBe(200);
    expect(list.body).toEqual([expect.objectContaining({ userId: u.id, devices: 1 })]);
    expect((await withToken(dev).delete(`/api/users/${u.id}/face`)).status).toBe(204);
    expect(await live(u.id)).toBe(0);
    expect(await prisma.notification.count({ where: { userId: u.id, kind: "faceLogin.removed" } })).toBe(1);
    // A teacher cannot.
    const t = await tokenOf("sara");
    expect((await withToken(t).delete(`/api/users/${u.id}/face`)).status).toBe(403);
  });

  it("losing the permission stops sign-in at once, and the sweep clears the rest", async () => {
    const { u, b } = await ready();
    await prisma.rolePermission.deleteMany({ where: { permissionKey: "signin.face", role: { key: "teacher" } } });
    expect((await tryFace([b], person(1))).status).toBe(401);
    const r = await sweepFaceLogins();
    expect(r.revoked).toBeGreaterThan(0);
    expect(await live(u.id)).toBe(0);
  });

  it("the sweep forgets computers unused for 90 days and faces of accounts switched off", async () => {
    const { u } = await ready();
    const old = new Date(Date.now() - 91 * 24 * 60 * 60 * 1000);
    await prisma.faceLoginDevice.updateMany({ where: { userId: u.id }, data: { createdAt: old } });
    expect((await sweepFaceLogins()).revoked).toBeGreaterThan(0);
    expect(await live(u.id)).toBe(0);

    const rohan = await staffer("rohan");
    await register("rohan", newBrowser(), person(2));
    await prisma.user.update({ where: { id: rohan.id }, data: { isActive: false } });
    await sweepFaceLogins();
    expect((await prisma.faceLogin.findFirstOrThrow({ where: { userId: rohan.id } })).revokedAt).not.toBeNull();
  });

  it("a new model version refuses the old sign-in until the person registers again", async () => {
    const { b } = await ready();
    await patchSettings({ loginModelVersion: "auraface-v2" });
    const oldPage = await tryFace([b], person(1));
    expect(oldPage.status).toBe(422);
    const newPage = await tryFace([b], person(1), { modelVersion: "auraface-v2" });
    expect(newPage.status).toBe(401);
  });
});

describe("limits", () => {
  it("locks a device after 8 wrong faces, exactly once, even when they arrive together", async () => {
    await staffer("sara");
    const b = newBrowser();
    const deviceId = await register("sara", b, person(1));
    const templates = probesOf(person(2), 3);
    const tries = Array.from({ length: 20 }, () => {
      const { nonce } = issueChallenge();
      return faceLogin({ nonce, modelVersion: MODEL, dtype: "f32", templates, attempts: [{ deviceId, signature: signFor(b, nonce, deviceId, templates) }] }).catch((e) => e);
    });
    const done = await Promise.all(tries);
    expect(done.every((e) => e.code === "face_refused")).toBe(true);
    const d = await prisma.faceLoginDevice.findUniqueOrThrow({ where: { id: deviceId } });
    expect(d.lockedUntil).not.toBeNull();
    expect(d.lockouts).toBe(1);
    // Locked: even the right face is refused the same way.
    expect((await tryFace([b], person(1))).status).toBe(401);
    expect((await prisma.faceLoginDevice.findUniqueOrThrow({ where: { id: deviceId } })).revokedAt).toBeNull();
  });

  it("forgets a device that keeps getting locked", async () => {
    await staffer("sara");
    const b = newBrowser();
    const deviceId = await register("sara", b, person(1));
    await prisma.faceLoginDevice.update({ where: { id: deviceId }, data: { lockouts: 2, lockoutsSince: new Date(), failures: 7, failWindowStart: new Date() } });
    const templates = probesOf(person(2), 3);
    const { nonce } = issueChallenge();
    await faceLogin({ nonce, modelVersion: MODEL, dtype: "f32", templates, attempts: [{ deviceId, signature: signFor(b, nonce, deviceId, templates) }] }).catch(() => undefined);
    expect((await prisma.faceLoginDevice.findUniqueOrThrow({ where: { id: deviceId } })).revokedAt).not.toBeNull();
  });

  it("stops an address after 10 refused tries in a minute", async () => {
    for (let i = 0; i < 10; i++) {
      const r = await tryFace([{ ...newBrowser(), deviceId: "x" }], person(1));
      expect(r.status).toBe(401);
    }
    const blocked = await request(app).post("/api/auth/face/challenge");
    expect(blocked.status).toBe(429);
  });
});

describe("when face sign-in is not available", () => {
  it("answers 503 with a way forward, never naming the key", async () => {
    const was = process.env.FACE_KEY;
    delete process.env.FACE_KEY;
    process.env.FACE_KEY_FILE = "/nonexistent-dir/for-tests/face-key.json";
    resetFaceKeyCache();
    try {
      const info = await request(app).get("/api/auth/face/info");
      expect(info.body.available).toBe(false);
      const res = await request(app).post("/api/auth/face/challenge");
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe("face_unavailable");
      expect(res.body.error.message).toMatch(/password/);
      expect(res.body.error.message).not.toMatch(/key/i);
    } finally {
      process.env.FACE_KEY = was;
      delete process.env.FACE_KEY_FILE;
      resetFaceKeyCache();
    }
  });
});

describe("the log", () => {
  it("never holds a template, a signature, a device key, a nonce or the password", async () => {
    resetLogForTests();
    await staffer("sara");
    const b = newBrowser();
    const base = person(1);
    const body = registerBody(b, base);
    const t = await tokenOf("sara");
    const reg = await withToken(t).put("/api/auth/me/face").send(body);
    b.deviceId = reg.body.deviceId;
    const c = await request(app).post("/api/auth/face/challenge");
    const templates = probesOf(base, 3);
    const signature = signFor(b, c.body.nonce, b.deviceId!, templates);
    const res = await request(app).post("/api/auth/face-login").send({ nonce: c.body.nonce, modelVersion: MODEL, dtype: "f32", templates, attempts: [{ deviceId: b.deviceId, signature }] });
    expect(res.status).toBe(200);

    const text = JSON.stringify(recent());
    expect(text.length).toBeGreaterThan(200);
    for (const secret of [...body.templates, ...templates, signature, b.publicKey, c.body.nonce, res.body.token]) {
      expect(text.includes(secret), `log holds ${secret.slice(0, 12)}…`).toBe(false);
    }
    expect(text.includes(`"${PASSWORD}"`)).toBe(false);
  });
});
