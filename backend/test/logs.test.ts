import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { prisma, resetDomain, authed, teacherFields, pw } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { recent, resetLogForTests, shape, HIDDEN, type LogEntry } from "../src/log/logger.js";
import { account } from "./weekFixture.js";

const app = createApp();
beforeEach(async () => {
  await resetDomain();
  resetLogForTests();
});

const roleId = async (key: string) => (await prisma.role.findUniqueOrThrow({ where: { key } })).id;

async function makeUser(devToken: string, username: string, key: string) {
  const res = await request(app).post("/api/users").set("Authorization", `Bearer ${devToken}`)
    .send({ username, name: username, password: pw(username), roleId: await roleId(key), ...(await teacherFields(key, username)) });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
}

const byReq = (id: string) => recent(0).filter((e) => e.req === id);

describe("system log", () => {
  it("follows one request from arrival, through the service, into the database and back", async () => {
    const dev = await authed(app);
    const res = await dev.post("/api/streams").send({ code: "BCA", name: "BCA" });
    expect(res.status).toBe(201);

    const id = res.headers["x-request-id"];
    expect(id).toMatch(/^[0-9a-f]{12}$/);
    const entries = byReq(id);
    const ev = (name: string) => entries.filter((e) => e.ev === name);

    expect(ev("http.in")).toHaveLength(1);
    const out = ev("http.out")[0];
    expect(out).toMatchObject({ status: 201, user: "dev", role: "dev", lvl: "info" });

    // The service call, and the row it wrote as its child.
    const call = ev("fn.call").find((e) => e.area === "streams");
    expect(call?.fn).toBe("createStream");
    const write = ev("db").find((e) => e.model === "Stream" && e.op === "create");
    expect(write?.parent).toBe(call?.span);
    expect(write?.lvl).toBe("info");
    expect((write?.data as { got: { id: string } }).got.id).toBe(res.body.id);
    expect(ev("fn.ok").find((e) => e.span === call?.span)?.ms).toBeGreaterThanOrEqual(0);
  });

  it("hides a person's contact details, notes and own-field answers, wherever they sit", () => {
    const student = {
      name: "Asha", rollNo: "26BCA235", phone: "9876500001", fatherPhone: "9876500002", motherPhone: "9876500003",
      email: "asha@example.com", address: "12 Hill Road", bloodGroup: "B+",
      fields: { hobby: "chess" }, values: [{ text: "allergic to nuts" }],
    };
    const out = JSON.stringify(shape({ students: [student], leave: { reason: "hospital visit", decisionNote: "get well" }, body: "private words", q: "98765" }));
    for (const personal of ["9876500001", "9876500002", "9876500003", "asha@example.com", "12 Hill Road", "B+", "chess", "allergic", "hospital", "get well", "private words", "98765"]) {
      expect(out).not.toContain(personal);
    }
    // What is needed to find a fault stays.
    expect(out).toContain("26BCA235");
  });

  it("hides the caption a teacher writes under a file (it may name a student)", () => {
    const out = JSON.stringify(shape({ files: [{ uploadId: "u1", caption: "Riya's answer, the model one" }], fileNames: ["a.pdf"] }));
    expect(out).not.toContain("Riya");
    expect(out).toContain("u1");
    expect(out).toContain("a.pdf");
  });

  it("never writes what people message each other", async () => {
    const teacher = await account("rohan", "teacher", "ROHAN");
    const dev = await authed(app);
    expect((await dev.post(`/api/messages/threads/${teacher.id}`).send({ body: "Your wife called, please ring home" })).status).toBe(201);
    expect(JSON.stringify(recent(0))).not.toContain("ring home");
  });

  it("never writes a password, token or card code anywhere in the log", async () => {
    const login = await request(app).post("/api/auth/login").send({ username: "dev", password: "dev123" });
    const token = login.body.token as string;
    const as = (r: request.Test) => r.set("Authorization", `Bearer ${token}`);
    expect((await as(request(app).post("/api/auth/me/password")).send({ current: "dev123", next: "dev-own-choice" })).status).toBe(204);
    const card = await as(request(app).post("/api/auth/me/qr"));
    expect(card.status).toBe(200);
    await request(app).post("/api/auth/qr-login").send({ code: card.body.cardCode });
    await request(app).post("/api/auth/qr-login").send({ code: card.body.payload });
    // One-time passwords: a new account's and a reset's.
    const made = await as(request(app).post("/api/users")).send({ username: "clerk", name: "Clerk", roleId: (await prisma.role.findUniqueOrThrow({ where: { key: "registrar" } })).id });
    const reset = await as(request(app).post(`/api/users/${made.body.id}/reset-password`));
    expect(made.body.firstPassword && reset.body.password).toBeTruthy();

    const all = JSON.stringify(recent(0));
    for (const secret of ["dev123", "dev-own-choice", made.body.firstPassword, reset.body.password, token, card.body.payload, card.body.cardCode, card.body.cardCode.replace(/-/g, "")]) {
      expect(all).not.toContain(secret);
    }
    const loginCall = recent(0).find((e) => e.ev === "fn.call" && e.fn === "login");
    // Password and the device hash (the 3rd argument) are both hidden.
    expect(loginCall?.data).toEqual(["dev", HIDDEN, HIDDEN]);
  });

  it("logs a refusal as a warning with the reason, and hands the caller a reference", async () => {
    const res = await request(app).post("/api/auth/login").send({ username: "dev", password: "wrong" });
    expect(res.status).toBe(401);
    expect(res.body.error.requestId).toBe(res.headers["x-request-id"]);
    const fail = byReq(res.body.error.requestId).find((e) => e.ev === "fn.fail");
    expect(fail).toMatchObject({ lvl: "warn", area: "auth", fn: "login", status: 401 });
  });

  it("is readable by the developer only, and can't be given to any other role", async () => {
    const dev = await authed(app);
    await makeUser(dev.token, "reg", "registrar");
    const reg = await authed(app, "reg", pw("reg"));

    expect((await reg.get("/api/logs")).status).toBe(403);
    const mine = await dev.get("/api/logs");
    expect(mine.status).toBe(200);
    expect((mine.body.entries as LogEntry[]).some((e) => e.ev === "http.out")).toBe(true);
    // Reading the log does not log the reading — but a refused attempt to read it is kept.
    const logsOut = recent(0).filter((e) => e.ev === "http.out" && e.msg.startsWith("GET /api/logs"));
    expect(logsOut.map((e) => [e.user, e.status])).toEqual([["reg", 403]]);

    const give = await dev.put(`/api/roles/${await roleId("registrar")}/permissions`).send({ permissions: ["setup.read", "logs.read"] });
    expect(give.status).toBe(403);
    const make = await dev.post("/api/roles").send({ key: "spy", name: "Spy", permissions: ["logs.read"] });
    expect(make.status).toBe(403);
  });

  it("finds one whole request by its id", async () => {
    const dev = await authed(app);
    const res = await dev.get("/api/streams");
    const found = await dev.get(`/api/logs?req=${res.headers["x-request-id"]}`);
    expect(found.status).toBe(200);
    const evs = (found.body.entries as LogEntry[]).map((e) => e.ev);
    expect(evs).toEqual(expect.arrayContaining(["http.in", "fn.call", "db", "fn.ok", "http.out"]));
  });
});

describe("shape()", () => {
  it("hides secret keys, trims long values and survives cycles", () => {
    const cyclic: Record<string, unknown> = { name: "x" };
    cyclic.self = cyclic;
    const out = shape({
      passwordHash: "abc", token: "t", mustChangePassword: true, name: "Sara",
      list: Array.from({ length: 30 }, (_, i) => i), long: "a".repeat(1000), cyclic,
    }) as Record<string, unknown>;
    expect(out.passwordHash).toBe(HIDDEN);
    expect(out.token).toBe(HIDDEN);
    expect(out.mustChangePassword).toBe(true);
    expect(out.name).toBe("Sara");
    expect((out.list as unknown[]).at(-1)).toBe("… 18 more (30 in all)");
    expect(String(out.long)).toMatch(/…\(\+600 chars\)$/);
    expect((out.cyclic as Record<string, unknown>).self).toBe("<circular>");
  });
});
