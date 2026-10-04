import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { resetDomain, authed, prisma } from "./helpers.js";
import { createApp } from "../src/http/server.js";

const app = createApp();
beforeEach(resetDomain);

/** Look up a seeded default role's id by its key. */
async function roleId(key: string): Promise<string> {
  const r = await prisma.role.findUniqueOrThrow({ where: { key } });
  return r.id;
}

/** Create a user in a given role via the API (as dev) and return its id. */
async function makeUser(devToken: string, username: string, key: string) {
  const res = await request(app).post("/api/users").set("Authorization", `Bearer ${devToken}`)
    .send({ username, name: username, roleId: await roleId(key) });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.id as string;
}

describe("authentication", () => {
  it("logs in the seeded dev and returns a token + permissions", async () => {
    const res = await request(app).post("/api/auth/login").send({ username: "dev", password: "dev123" });
    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe("string");
    expect(res.body.user.role.key).toBe("dev");
    expect(res.body.permissions).toContain("users.manage");
  });

  it("rejects a wrong password with a vague 401", async () => {
    const res = await request(app).post("/api/auth/login").send({ username: "dev", password: "nope" });
    expect(res.status).toBe(401);
    expect(res.body.error.message).toMatch(/invalid username or password/i);
  });

  it("rejects an unknown user with the same vague 401", async () => {
    const res = await request(app).post("/api/auth/login").send({ username: "ghost", password: "x" });
    expect(res.status).toBe(401);
    expect(res.body.error.message).toMatch(/invalid username or password/i);
  });

  it("reports the current user at /me", async () => {
    const dev = await authed(app);
    const res = await dev.get("/api/auth/me");
    expect(res.status).toBe(200);
    expect(res.body.user.username).toBe("dev");
    expect(res.body.impersonating).toBe(false);
    expect(res.body.permissions).toContain("roles.manage");
  });

  it("logout revokes the session", async () => {
    const dev = await authed(app);
    expect((await dev.get("/api/streams")).status).toBe(200);
    expect((await dev.post("/api/auth/logout")).status).toBe(204);
    // Same token is now dead.
    const after = await request(app).get("/api/streams").set("Authorization", `Bearer ${dev.token}`);
    expect(after.status).toBe(401);
  });
});

describe("permission enforcement", () => {
  it("lets registrar read setup but not write it", async () => {
    const dev = await authed(app);
    await makeUser(dev.token, "reg", "registrar");
    const reg = await authed(app, "reg", "reg123");

    expect((await reg.get("/api/streams")).status).toBe(200); // setup.read
    const write = await reg.post("/api/streams").send({ code: "X", name: "X" });
    expect(write.status).toBe(403); // no streams.write
    expect(write.body.error.code).toBe("forbidden");
  });

  it("gives a bare teacher neither read nor write of setup", async () => {
    const dev = await authed(app);
    await makeUser(dev.token, "teach", "teacher");
    const teach = await authed(app, "teach", "teach123");
    expect((await teach.get("/api/streams")).status).toBe(403);
    // ...but the catalog is open to any signed-in user.
    expect((await teach.get("/api/catalog/period-slots")).status).toBe(200);
  });

  it("blocks non-admins from user and role management", async () => {
    const dev = await authed(app);
    await makeUser(dev.token, "reg", "registrar");
    const reg = await authed(app, "reg", "reg123");
    expect((await reg.get("/api/users")).status).toBe(403);
    expect((await reg.get("/api/roles")).status).toBe(403);
  });
});

describe("dynamic roles", () => {
  it("creates a role, grants a permission, and a user in it gains that access", async () => {
    const dev = await authed(app);
    // New role that can write rooms only.
    const create = await dev.post("/api/roles").send({ key: "roomkeeper", name: "Room Keeper", permissions: ["setup.read", "rooms.write"] });
    expect(create.status).toBe(201);
    const rk = create.body;
    expect(rk.permissions).toEqual(expect.arrayContaining(["rooms.write", "setup.read"]));

    const uid = await dev.post("/api/users").send({ username: "keeper", name: "Keeper", roleId: rk.id });
    expect(uid.status).toBe(201);
    const keeper = await authed(app, "keeper", "keeper123");
    expect((await keeper.post("/api/rooms").send({ name: "Lab 9", type: "COMPUTER_LAB" })).status).toBe(201);
    // but not streams
    expect((await keeper.post("/api/streams").send({ code: "Z", name: "Z" })).status).toBe(403);
  });

  it("rejects an unknown permission key", async () => {
    const dev = await authed(app);
    const res = await dev.post("/api/roles").send({ key: "weird", name: "Weird", permissions: ["does.not.exist"] });
    expect(res.status).toBe(422);
  });

  it("lists the permission catalog for the role editor", async () => {
    const dev = await authed(app);
    const res = await dev.get("/api/permissions");
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThanOrEqual(10);
    expect(res.body.map((p: { key: string }) => p.key)).toContain("impersonate");
  });
});

describe("role guard rails", () => {
  it("refuses to delete the system role", async () => {
    const dev = await authed(app);
    const res = await dev.delete(`/api/roles/${await roleId("dev")}`);
    expect(res.status).toBe(403);
  });

  it("refuses to edit the system role's permissions", async () => {
    const dev = await authed(app);
    const res = await dev.put(`/api/roles/${await roleId("dev")}/permissions`).send({ permissions: [] });
    expect(res.status).toBe(403);
  });

  it("refuses to delete a role that still has users", async () => {
    const dev = await authed(app);
    await makeUser(dev.token, "reg", "registrar");
    const res = await dev.delete(`/api/roles/${await roleId("registrar")}`);
    expect(res.status).toBe(409);
  });

  it("deletes an empty custom role", async () => {
    const dev = await authed(app);
    const created = await dev.post("/api/roles").send({ key: "temp", name: "Temp" });
    const res = await dev.delete(`/api/roles/${created.body.id}`);
    expect(res.status).toBe(204);
  });
});

describe("lockout guard", () => {
  it("refuses to deactivate the last admin", async () => {
    const dev = await authed(app);
    const me = await dev.get("/api/auth/me");
    const res = await dev.post(`/api/users/${me.body.user.id}/deactivate`);
    expect(res.status).toBe(403);
    expect(res.body.error.message).toMatch(/no active account/i);
  });

  it("allows deactivating an admin when another admin remains", async () => {
    const dev = await authed(app);
    // A second dev-role account.
    const otherId = await makeUser(dev.token, "dev2", "dev");
    const res = await dev.post(`/api/users/${otherId}/deactivate`);
    expect(res.status).toBe(200);
    expect(res.body.isActive).toBe(false);
  });
});

describe("password reset", () => {
  it("resets to <username>123 and kills the target's sessions", async () => {
    const dev = await authed(app);
    const uid = await makeUser(dev.token, "reg", "registrar");
    const reg = await authed(app, "reg", "reg123");
    expect((await reg.get("/api/streams")).status).toBe(200);

    const reset = await dev.post(`/api/users/${uid}/reset-password`);
    expect(reset.status).toBe(200);
    expect(reset.body.password).toBe("reg123");
    // reg's old session is dead...
    expect((await request(app).get("/api/streams").set("Authorization", `Bearer ${reg.token}`)).status).toBe(401);
    // ...and the reset password still logs in.
    expect((await authed(app, "reg", "reg123")).token).toBeTruthy();
  });
});

describe("impersonation", () => {
  it("lets a dev act as another user and step back out", async () => {
    const dev = await authed(app);
    const uid = await makeUser(dev.token, "reg", "registrar");

    const imp = await dev.post(`/api/auth/impersonate/${uid}`);
    expect(imp.status).toBe(200);
    const impToken = imp.body.token as string;

    const me = await request(app).get("/api/auth/me").set("Authorization", `Bearer ${impToken}`);
    expect(me.body.user.username).toBe("reg");
    expect(me.body.impersonating).toBe(true);
    // Acting as registrar: can read, cannot write.
    expect((await request(app).get("/api/streams").set("Authorization", `Bearer ${impToken}`)).status).toBe(200);
    expect((await request(app).post("/api/streams").set("Authorization", `Bearer ${impToken}`).send({ code: "Q", name: "Q" })).status).toBe(403);

    // Stop impersonation kills that session; the dev's original token still works.
    expect((await request(app).post("/api/auth/stop-impersonation").set("Authorization", `Bearer ${impToken}`)).status).toBe(204);
    expect((await request(app).get("/api/auth/me").set("Authorization", `Bearer ${impToken}`)).status).toBe(401);
    expect((await dev.get("/api/streams")).status).toBe(200);
  });

  it("the users list carries each teacher's code, so View as finds their week", async () => {
    const dev = await authed(app);
    const teacher = await prisma.teacher.create({ data: { employeeCode: "SARA", name: "Sara" } });
    const res = await dev.post("/api/users").send({ username: "sara2", name: "Sara", roleId: await roleId("teacher"), teacherId: teacher.id });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.teacherCode).toBe("SARA");
    const list = await dev.get("/api/users");
    const row = list.body.find((u: { username: string }) => u.username === "sara2");
    expect(row).toMatchObject({ teacherId: teacher.id, teacherCode: "SARA" });
    expect(row.teacher).toBeUndefined();
  });

  it("forbids impersonation without the permission", async () => {
    const dev = await authed(app);
    await makeUser(dev.token, "reg", "registrar");
    const reg = await authed(app, "reg", "reg123");
    const target = await prisma.user.findFirstOrThrow({ where: { username: "dev" } });
    expect((await reg.post(`/api/auth/impersonate/${target.id}`)).status).toBe(403);
  });
});

describe("audit trail", () => {
  it("records security-relevant actions", async () => {
    const dev = await authed(app);
    await makeUser(dev.token, "reg", "registrar");
    const res = await dev.get("/api/audit");
    expect(res.status).toBe(200);
    const actions = res.body.map((a: { action: string }) => a.action);
    expect(actions).toContain("login");
    expect(actions).toContain("user_create");
  });
});
