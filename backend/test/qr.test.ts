import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { resetDomain, authed, prisma, teacherFields, pw } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { resetQrAttempts } from "../src/http/routes/auth.js";

const app = createApp();
beforeEach(async () => {
  resetQrAttempts();
  await resetDomain();
});

async function roleId(key: string): Promise<string> {
  const r = await prisma.role.findUniqueOrThrow({ where: { key } });
  return r.id;
}

async function makeUser(devToken: string, username: string, key: string) {
  const res = await request(app)
    .post("/api/users")
    .set("Authorization", `Bearer ${devToken}`)
    .send({ username, name: username, password: pw(username), roleId: await roleId(key), ...(await teacherFields(key, username)) });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.id as string;
}

describe("QR identity sign-in", () => {
  it("issuing returns a payload that then successfully signs in and yields the right user and permission set", async () => {
    const dev = await authed(app);
    const userId = await makeUser(dev.token, "teacher1", "teacher");

    const issueRes = await dev.post(`/api/users/${userId}/qr`);
    expect(issueRes.status).toBe(200);
    expect(typeof issueRes.body.payload).toBe("string");
    expect(issueRes.body.payload).toMatch(/^CTS1:/);

    const loginRes = await request(app)
      .post("/api/auth/qr-login")
      .send({ code: issueRes.body.payload });

    expect(loginRes.status).toBe(200);
    expect(typeof loginRes.body.token).toBe("string");
    expect(loginRes.body.user.id).toBe(userId);
    expect(loginRes.body.user.username).toBe("teacher1");
    expect(Array.isArray(loginRes.body.permissions)).toBe(true);
  });

  it("the same payload works twice and stamps lastUsedAt", async () => {
    const dev = await authed(app);
    const userId = await makeUser(dev.token, "teacher2", "teacher");

    const issueRes = await dev.post(`/api/users/${userId}/qr`);
    const payload = issueRes.body.payload;

    const firstLogin = await request(app).post("/api/auth/qr-login").send({ code: payload });
    expect(firstLogin.status).toBe(200);

    const secondLogin = await request(app).post("/api/auth/qr-login").send({ code: payload });
    expect(secondLogin.status).toBe(200);

    const statusRes = await dev.get(`/api/users/${userId}/qr`);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.hasCredential).toBe(true);
    expect(statusRes.body.lastUsedAt).not.toBeNull();
  });

  it("a revoked credential fails", async () => {
    const dev = await authed(app);
    const userId = await makeUser(dev.token, "teacher3", "teacher");

    const issueRes = await dev.post(`/api/users/${userId}/qr`);
    const payload = issueRes.body.payload;

    const revokeRes = await dev.delete(`/api/users/${userId}/qr`);
    expect(revokeRes.status).toBe(204);

    const loginRes = await request(app).post("/api/auth/qr-login").send({ code: payload });
    expect(loginRes.status).toBe(401);
    expect(loginRes.body.error.code).toBe("card_replaced");
    expect(loginRes.body.error.message).toMatch(/no longer works/i);
  });

  it("re-issuing invalidates the previous payload", async () => {
    const dev = await authed(app);
    const userId = await makeUser(dev.token, "teacher4", "teacher");

    const issue1 = await dev.post(`/api/users/${userId}/qr`);
    const payload1 = issue1.body.payload;

    const issue2 = await dev.post(`/api/users/${userId}/qr`);
    const payload2 = issue2.body.payload;

    const loginOld = await request(app).post("/api/auth/qr-login").send({ code: payload1 });
    expect(loginOld.status).toBe(401);
    expect(loginOld.body.error.code).toBe("card_replaced");
    expect(loginOld.body.error.message).toMatch(/replaced by a newer card/i);

    const loginNew = await request(app).post("/api/auth/qr-login").send({ code: payload2 });
    expect(loginNew.status).toBe(200);
    expect(loginNew.body.user.id).toBe(userId);
  });

  it("a card this system never issued is told so, without saying whose it might be", async () => {
    const res1 = await request(app).post("/api/auth/qr-login").send({ code: "CTS1:cuid123.garbageSecret" });
    expect(res1.status).toBe(401);
    expect(res1.body.error.code).toBe("card_unknown");
    expect(res1.body.error.message).toMatch(/not from this system/i);

    const res2 = await request(app).post("/api/auth/qr-login").send({ code: "completely_invalid_code" });
    expect(res2.status).toBe(401);
    expect(res2.body.error.code).toBe("card_unknown");
  });

  it("a deactivated user's valid payload fails", async () => {
    const dev = await authed(app);
    const userId = await makeUser(dev.token, "teacher5", "teacher");

    const issueRes = await dev.post(`/api/users/${userId}/qr`);
    const payload = issueRes.body.payload;

    await dev.post(`/api/users/${userId}/deactivate`);

    const loginRes = await request(app).post("/api/auth/qr-login").send({ code: payload });
    expect(loginRes.status).toBe(401);
    expect(loginRes.body.error.code).toBe("account_off");
    expect(loginRes.body.error.message).toMatch(/switched off/i);
  });

  it("POST /api/users/:id/qr: a teacher gets 403; a registrar makes a teacher's card but never a registrar's or the developer's", async () => {
    const dev = await authed(app);
    await makeUser(dev.token, "reg", "registrar");
    const otherReg = await makeUser(dev.token, "reg3", "registrar");
    const targetId = await makeUser(dev.token, "teacher6", "teacher");
    const devId = (await dev.get("/api/auth/me")).body.user.id;

    const teach = await authed(app, "teacher6", pw("teacher6"));
    const denied = await teach.post(`/api/users/${targetId}/qr`);
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe("forbidden");

    const reg = await authed(app, "reg", pw("reg"));
    expect((await reg.post(`/api/users/${targetId}/qr`)).status).toBe(200);
    for (const id of [otherReg, devId]) {
      const res = await reg.post(`/api/users/${id}/qr`);
      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).not.toMatch(/CTS1:/);
    }
  });

  it("POST /api/auth/qr-login needs no session (it is public)", async () => {
    const dev = await authed(app);
    const userId = await makeUser(dev.token, "teacher7", "teacher");
    const issueRes = await dev.post(`/api/users/${userId}/qr`);

    // Public request with no Authorization header
    const loginRes = await request(app)
      .post("/api/auth/qr-login")
      .send({ code: issueRes.body.payload });

    expect(loginRes.status).toBe(200);
    expect(loginRes.body.user.username).toBe("teacher7");
  });

  it("GET /api/users/:id/qr never returns a secret", async () => {
    const dev = await authed(app);
    const userId = await makeUser(dev.token, "teacher8", "teacher");

    await dev.post(`/api/users/${userId}/qr`);
    const statusRes = await dev.get(`/api/users/${userId}/qr`);

    expect(statusRes.status).toBe(200);
    expect(statusRes.body).toHaveProperty("hasCredential");
    expect(statusRes.body).toHaveProperty("issuedAt");
    expect(statusRes.body).toHaveProperty("lastUsedAt");
    expect(statusRes.body.secret).toBeUndefined();
    expect(statusRes.body.payload).toBeUndefined();
    expect(statusRes.body.secretHash).toBeUndefined();
  });
});

// "Save teachers' cards" (app features/cards) fetches each card through this
// one route, so these refusals are the whole of what guards the saved folder.
describe("showing a staff card again (what saving teachers' cards uses)", () => {
  it("needs users.manage and a role below yours: a teacher and an equal registrar get 403 and no card", async () => {
    const dev = await authed(app);
    await makeUser(dev.token, "reg2", "registrar");
    const regTarget = await makeUser(dev.token, "reg4", "registrar");
    const targetId = await makeUser(dev.token, "teacher9", "teacher");
    await dev.post(`/api/users/${targetId}/qr`).expect(200);
    await dev.post(`/api/users/${regTarget}/qr`).expect(200);

    const teach = await authed(app, "teacher9", pw("teacher9"));
    const reg = await authed(app, "reg2", pw("reg2"));
    for (const res of [await teach.get(`/api/users/${targetId}/qr/card`), await reg.get(`/api/users/${regTarget}/qr/card`)]) {
      expect(res.status).toBe(403);
      expect(res.body.card).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toMatch(/CTS1:/);
    }
    expect((await reg.get(`/api/users/${targetId}/qr/card`)).status).toBe(200);
  });

  it("shows the card the teacher carries, never a new one, and each showing is in the audit log", async () => {
    const dev = await authed(app);
    const targetId = await makeUser(dev.token, "teacher10", "teacher");
    const made = (await dev.post(`/api/users/${targetId}/qr`).expect(200)).body;

    const first = (await dev.get(`/api/users/${targetId}/qr/card`).expect(200)).body.card;
    const second = (await dev.get(`/api/users/${targetId}/qr/card`).expect(200)).body.card;
    expect(first.payload).toBe(made.payload);
    expect(second.payload).toBe(made.payload);
    expect(await prisma.qrCredential.count({ where: { userId: targetId } })).toBe(1);
    await request(app).post("/api/auth/qr-login").send({ code: made.payload }).expect(200);

    const views = (await dev.get(`/api/audit?action=qr_view`).expect(200)).body as { targetId: string }[];
    expect(views.filter((v) => v.targetId === targetId)).toHaveLength(2);
  });

  it("a teacher with no card gets none: showing never makes one", async () => {
    const dev = await authed(app);
    const targetId = await makeUser(dev.token, "teacher11", "teacher");
    expect((await dev.get(`/api/users/${targetId}/qr/card`).expect(200)).body.card).toBeNull();
    expect(await prisma.qrCredential.count({ where: { userId: targetId } })).toBe(0);
  });

  it("a student's account cannot be reached through the staff route", async () => {
    const dev = await authed(app);
    const student = await prisma.user.create({
      data: { username: "stu-route", name: "Stu", passwordHash: "x", kind: "STUDENT", roleId: await roleId("student") },
    });
    const res = await dev.get(`/api/users/${student.id}/qr/card`);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.body.card).toBeUndefined();
  });
});

describe("card code typed by hand", () => {
  it("issuing returns a short card code, and typing it signs in however it is written", async () => {
    const dev = await authed(app);
    const userId = await makeUser(dev.token, "typer1", "teacher");

    const issueRes = await dev.post(`/api/users/${userId}/qr`);
    expect(issueRes.body.cardCode).toMatch(/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);

    const code: string = issueRes.body.cardCode;
    for (const typed of [code, code.toLowerCase(), code.replace(/-/g, ""), ` ${code.replace(/-/g, " ")} `]) {
      const res = await request(app).post("/api/auth/qr-login").send({ code: typed });
      expect(res.status, typed).toBe(200);
      expect(res.body.user.id).toBe(userId);
    }
  });

  it("the typed code stops working with its card", async () => {
    const dev = await authed(app);
    const userId = await makeUser(dev.token, "typer2", "teacher");
    const first = await dev.post(`/api/users/${userId}/qr`);
    await dev.post(`/api/users/${userId}/qr`);

    const res = await request(app).post("/api/auth/qr-login").send({ code: first.body.cardCode });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("card_replaced");
  });

  it("every refusal points to another way in", async () => {
    const res = await request(app).post("/api/auth/qr-login").send({ code: "AAAA-BBBB-CCCC" });
    expect(res.status).toBe(401);
    expect(res.body.error.message).toMatch(/password/i);
  });
});

describe("attempt limit", () => {
  it("never slows down people whose card works — a shared front-desk computer signs in a queue", async () => {
    const dev = await authed(app);
    const userId = await makeUser(dev.token, "queue1", "teacher");
    const { payload } = (await dev.post(`/api/users/${userId}/qr`)).body;
    for (let i = 0; i < 12; i++) {
      const res = await request(app).post("/api/auth/qr-login").send({ code: payload });
      expect(res.status, `sign-in ${i + 1}`).toBe(200);
    }
  });

  it("still stops someone guessing", async () => {
    for (let i = 0; i < 10; i++) {
      expect((await request(app).post("/api/auth/qr-login").send({ code: "AAAA-BBBB-CCCC" })).status).toBe(401);
    }
    const res = await request(app).post("/api/auth/qr-login").send({ code: "AAAA-BBBB-CCCC" });
    expect(res.status).toBe(429);
    expect(res.body.error.message).toMatch(/password/i);
  });
});
