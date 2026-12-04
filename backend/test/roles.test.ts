import { beforeEach, describe, expect, it } from "vitest";
import { resetDomain, authed, prisma, pw } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import * as users from "../src/services/users.js";

const app = createApp();
beforeEach(resetDomain);

const roleId = async (key: string) => (await prisma.role.findUniqueOrThrow({ where: { key } })).id;

/** A staff sign-in in the given role, signed in. */
async function staffIn(username: string, roleKey: string) {
  await users.createUser({ username, name: username, password: pw(username), roleId: await roleId(roleKey) });
  return authed(app, username, pw(username));
}

describe("roles made in the role builder", () => {
  it("keeps the tabs it was given, and its people get exactly those powers", async () => {
    const dev = await authed(app);
    const made = await dev.post("/api/roles").send({ key: "exam-office", name: "Exam office", permissions: ["setup.read", "rooms.write"] });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ key: "exam-office", userCount: 0 });

    const set = await dev.put(`/api/roles/${made.body.id}/permissions`).send({ permissions: ["setup.read", "rooms.write", "timetable.read"] });
    expect(set.status).toBe(200);
    expect([...set.body.permissions].sort()).toEqual(["rooms.write", "setup.read", "timetable.read"]);

    const clerk = await staffIn("clerk", "exam-office");
    const me = await clerk.get("/api/auth/me");
    expect([...me.body.permissions].sort()).toEqual(["rooms.write", "setup.read", "timetable.read"]);
    expect(me.body.user.role).toMatchObject({ key: "exam-office", name: "Exam office" });
    expect((await clerk.get("/api/rooms")).status).toBe(200);
    expect((await clerk.get("/api/users")).status).toBe(403);
  });
});

describe("giving someone a role", () => {
  it("an account manager reads the roles but cannot change them", async () => {
    const dev = await authed(app);
    await dev.post("/api/roles").send({ key: "office-head", name: "Office head", permissions: ["users.manage", "setup.read"] });
    const head = await staffIn("head", "office-head");
    expect((await head.get("/api/roles")).status).toBe(200);
    expect((await head.post("/api/roles").send({ key: "x", name: "X" })).status).toBe(403);
  });

  it("nobody gives a role that can do more than their own", async () => {
    const dev = await authed(app);
    await dev.post("/api/roles").send({ key: "office-head", name: "Office head", permissions: ["users.manage", "setup.read"] });
    const narrow = await dev.post("/api/roles").send({ key: "front-desk", name: "Front desk", permissions: ["setup.read"] });
    const head = await staffIn("head", "office-head");

    const more = await head.post("/api/users").send({ username: "a", name: "A", roleId: await roleId("registrar") });
    expect(more.status).toBe(403);
    const devRole = await head.post("/api/users").send({ username: "b", name: "B", roleId: await roleId("dev") });
    expect(devRole.status).toBe(403);

    const ok = await head.post("/api/users").send({ username: "c", name: "C", roleId: narrow.body.id });
    expect(ok.status).toBe(201);
    const raise = await head.patch(`/api/users/${ok.body.id}`).send({ roleId: await roleId("registrar") });
    expect(raise.status).toBe(403);
  });
});

/**
 * The second rule beside the lockout guard: nobody reaches past what they hold.
 * Holding roles.manage, users.manage or impersonate lets you work on roles and
 * accounts at or below your own, never on one that can do more, nor on dev.
 */
describe("nobody reaches past what they hold", () => {
  const KEEPER = ["roles.manage", "users.manage", "impersonate", "setup.read"];

  async function setup() {
    const dev = await authed(app);
    const keeperRole = await dev.post("/api/roles").send({ key: "access-keeper", name: "Access keeper", permissions: KEEPER });
    const narrow = await dev.post("/api/roles").send({ key: "front-desk", name: "Front desk", permissions: ["setup.read"] });
    const keeper = await staffIn("keeper", "access-keeper");
    const devId = (await prisma.user.findUniqueOrThrow({ where: { username: "dev" } })).id;
    const registrar = await dev.post("/api/users").send({ username: "reg", name: "Reg", password: pw("reg"), roleId: await roleId("registrar") });
    const desk = await dev.post("/api/users").send({ username: "desk", name: "Desk", password: pw("desk"), roleId: narrow.body.id });
    return { dev, keeper, keeperRoleId: keeperRole.body.id as string, narrowId: narrow.body.id as string, devId, regId: registrar.body.id as string, deskId: desk.body.id as string };
  }

  it("a role manager cannot write a permission they do not hold, nor touch a role that holds one", async () => {
    const { dev, keeper, keeperRoleId, narrowId } = await setup();
    expect((await keeper.post("/api/roles").send({ key: "ok", name: "Ok", permissions: ["setup.read"] })).status).toBe(201);
    expect((await keeper.post("/api/roles").send({ key: "up", name: "Up", permissions: ["rooms.write"] })).status).toBe(403);

    // Their own role, upward: refused.
    expect((await keeper.put(`/api/roles/${keeperRoleId}/permissions`).send({ permissions: [...KEEPER, "rooms.write"] })).status).toBe(403);
    // A role above them: not renamed, not re-permissioned (not even downward), not deleted.
    const registrar = await roleId("registrar");
    expect((await keeper.patch(`/api/roles/${registrar}`).send({ name: "Mine now" })).status).toBe(403);
    expect((await keeper.put(`/api/roles/${registrar}/permissions`).send({ permissions: ["setup.read"] })).status).toBe(403);
    const lab = await dev.post("/api/roles").send({ key: "lab", name: "Lab", permissions: ["rooms.write"] });
    expect((await keeper.delete(`/api/roles/${lab.body.id}`)).status).toBe(403);
    // A role at or below them is theirs to change.
    expect((await keeper.put(`/api/roles/${narrowId}/permissions`).send({ permissions: ["setup.read", "users.manage"] })).status).toBe(200);
    expect((await prisma.role.findUniqueOrThrow({ where: { key: "registrar" } })).name).not.toBe("Mine now");
  });

  it("an account manager cannot reset, change or switch off dev or anyone who can do more", async () => {
    const { keeper, devId, regId, deskId } = await setup();
    for (const id of [devId, regId]) {
      expect((await keeper.post(`/api/users/${id}/reset-password`)).status).toBe(403);
      expect((await keeper.patch(`/api/users/${id}`).send({ name: "Taken" })).status).toBe(403);
      expect((await keeper.post(`/api/users/${id}/deactivate`)).status).toBe(403);
    }
    expect((await prisma.user.findUniqueOrThrow({ where: { id: devId } })).isActive).toBe(true);
    // Someone below them: allowed.
    expect((await keeper.post(`/api/users/${deskId}/reset-password`)).status).toBe(200);
    expect((await keeper.patch(`/api/users/${deskId}`).send({ name: "Front desk 2" })).status).toBe(200);
  });

  it("nobody views as dev or as an account that can do more", async () => {
    const { keeper, devId, regId, deskId } = await setup();
    expect((await keeper.post(`/api/auth/impersonate/${devId}`)).status).toBe(403);
    expect((await keeper.post(`/api/auth/impersonate/${regId}`)).status).toBe(403);
    expect((await keeper.post(`/api/auth/impersonate/${deskId}`)).status).toBe(200);
  });

  it("nobody sees, makes or cancels the sign-in card of an account above them", async () => {
    const { keeper, devId, regId, deskId } = await setup();
    for (const id of [devId, regId]) {
      expect((await keeper.get(`/api/users/${id}/qr`)).status).toBe(403);
      expect((await keeper.get(`/api/users/${id}/qr/card`)).status).toBe(403);
      expect((await keeper.post(`/api/users/${id}/qr`)).status).toBe(403);
      expect((await keeper.delete(`/api/users/${id}/qr`)).status).toBe(403);
    }
    expect((await keeper.post(`/api/users/${deskId}/qr`)).status).toBe(200);
  });

  it("dev, holding everything, still does all of it", async () => {
    const { dev, regId } = await setup();
    expect((await dev.post(`/api/users/${regId}/reset-password`)).status).toBe(200);
    expect((await dev.post(`/api/auth/impersonate/${regId}`)).status).toBe(200);
  });
});
