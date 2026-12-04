import { beforeEach, describe, expect, it } from "vitest";
import { resetDomain, authed, prisma, pw, teacherFields } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import * as users from "../src/services/users.js";
import { isBelow } from "../src/services/access.js";
import { DEFAULT_ROLES } from "../src/auth/permissions.js";

/**
 * The registrar's powers (owner, October 2026) and the rule that keeps them
 * safe: everything given, written or acted on must be strictly below the
 * actor's own role. Each refusal has its own check.
 */
const app = createApp();
beforeEach(resetDomain);

const roleId = async (key: string) => (await prisma.role.findUniqueOrThrow({ where: { key } })).id;
const REGISTRAR = DEFAULT_ROLES.find((r) => r.key === "registrar")!.permissions;

async function account(username: string, roleKey: string) {
  const u = await users.createUser({ username, name: username, password: pw(username), roleId: await roleId(roleKey), ...(await teacherFields(roleKey, username)) });
  return u!.id;
}
async function signedIn(username: string, roleKey: string) {
  const id = await account(username, roleKey);
  return { id, api: await authed(app, username, pw(username)) };
}

describe("strictly below", () => {
  it("compares power without the self-service keys, and the developer is above everyone", () => {
    const h = (keys: string[], isSystem = false) => ({ isSystem, keys: new Set(keys) });
    expect(isBelow(h(["a"]), h(["a", "b"]))).toBe(true);
    expect(isBelow(h(["a", "b"]), h(["a", "b"]))).toBe(false);
    expect(isBelow(h(["a", "c"]), h(["a", "b", "d"]))).toBe(false);
    // Own leave and own material give no power over anyone.
    expect(isBelow(h(["a", "leave.request", "material.manage"]), h(["a", "b"]))).toBe(true);
    expect(isBelow(h(["a", "b", "leave.request"]), h(["a", "b"]))).toBe(false);
    expect(isBelow(h(["a"], true), h(["a", "b"]))).toBe(false);
    expect(isBelow(h(["a"], true), h([], true))).toBe(true);
  });
});

describe("the registrar's role", () => {
  it("holds students, accounts, roles, the audit log and drafts, never the rules, publishing, settings or the system log", async () => {
    const reg = await signedIn("rekha", "registrar");
    const me = (await reg.api.get("/api/auth/me")).body.permissions as string[];
    for (const k of ["students.manage", "users.manage", "roles.manage", "audit.read", "timetable.manage", "grid.edit"]) expect(me).toContain(k);
    for (const k of ["rules.manage", "timetable.publish", "students.settings", "logs.read", "impersonate"]) expect(me).not.toContain(k);
  });
});

describe("accounts a registrar may make", () => {
  it("makes teacher and staff accounts below them", async () => {
    const { api } = await signedIn("rekha", "registrar");
    const office = await prisma.role.create({ data: { key: "front-desk", name: "Front desk", permissions: { create: [{ permissionKey: "students.read" }] } } });
    const t = await teacherFields("teacher", "newteach");
    expect((await api.post("/api/users").send({ username: "newteach", name: "New Teacher", roleId: await roleId("teacher"), ...t })).status).toBe(201);
    expect((await api.post("/api/users").send({ username: "desk1", name: "Desk", roleId: office.id })).status).toBe(201);
  });

  it("refuses a registrar or developer account, made new or by moving someone up", async () => {
    const { api } = await signedIn("rekha", "registrar");
    for (const key of ["registrar", "dev"]) {
      const res = await api.post("/api/users").send({ username: `x-${key}`, name: "X", roleId: await roleId(key) });
      expect(res.status).toBe(403);
    }
    const teach = await account("tina", "teacher");
    const up = await api.patch(`/api/users/${teach}`).send({ roleId: await roleId("registrar") });
    expect(up.status).toBe(403);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: teach }, include: { role: true } })).role.key).toBe("teacher");
  });

  it("refuses their own role and switching themselves off", async () => {
    const { id, api } = await signedIn("rekha", "registrar");
    const office = await prisma.role.create({ data: { key: "front-desk", name: "Front desk", permissions: { create: [{ permissionKey: "students.read" }] } } });
    expect((await api.patch(`/api/users/${id}`).send({ roleId: office.id })).status).toBe(403);
    expect((await api.patch(`/api/users/${id}`).send({ isActive: false })).status).toBe(403);
    expect((await api.post(`/api/users/${id}/deactivate`)).status).toBe(403);
    // Their own name stays theirs to fix.
    expect((await api.patch(`/api/users/${id}`).send({ name: "Rekha Sinha" })).status).toBe(200);
  });

  it("cannot edit, reset, switch off or see the card of another registrar or the developer", async () => {
    const { api } = await signedIn("rekha", "registrar");
    const other = await account("ravi", "registrar");
    const devId = (await prisma.user.findUniqueOrThrow({ where: { username: "dev" } })).id;
    for (const id of [other, devId]) {
      expect((await api.patch(`/api/users/${id}`).send({ name: "Taken" })).status).toBe(403);
      expect((await api.post(`/api/users/${id}/reset-password`)).status).toBe(403);
      expect((await api.post(`/api/users/${id}/deactivate`)).status).toBe(403);
      expect((await api.get(`/api/users/${id}/qr/card`)).status).toBe(403);
    }
    const dev = await prisma.user.findUniqueOrThrow({ where: { id: devId } });
    expect(dev.isActive).toBe(true);
    expect(dev.name).not.toBe("Taken");
  });

  it("resets and switches off a teacher below them", async () => {
    const { api } = await signedIn("rekha", "registrar");
    const teach = await account("tina", "teacher");
    expect((await api.post(`/api/users/${teach}/reset-password`)).status).toBe(200);
    expect((await api.post(`/api/users/${teach}/deactivate`)).status).toBe(200);
  });
});

describe("roles a registrar may make", () => {
  it("makes a role below them and gives it", async () => {
    const { api } = await signedIn("rekha", "registrar");
    const made = await api.post("/api/roles").send({ key: "front-desk", name: "Front desk", permissions: ["students.read", "setup.read"] });
    expect(made.status).toBe(201);
    expect((await api.post("/api/users").send({ username: "desk1", name: "Desk", roleId: made.body.id })).status).toBe(201);
  });

  it("refuses a twin of their own role, or a twin with only self-service keys added", async () => {
    const { api } = await signedIn("rekha", "registrar");
    expect((await api.post("/api/roles").send({ key: "reg-twin", name: "Twin", permissions: REGISTRAR })).status).toBe(403);
    expect((await api.post("/api/roles").send({ key: "reg-twin2", name: "Twin", permissions: [...REGISTRAR, "leave.request", "material.manage"] })).status).toBe(403);
    expect(await prisma.role.count({ where: { key: { in: ["reg-twin", "reg-twin2"] } } })).toBe(0);
  });

  it("refuses the rules, publishing and the system log in any role", async () => {
    const { api } = await signedIn("rekha", "registrar");
    for (const k of ["rules.manage", "timetable.publish", "logs.read"]) {
      expect((await api.post("/api/roles").send({ key: `r-${k.replace(".", "-")}`, name: "X", permissions: ["students.read", k] })).status).toBe(403);
    }
  });

  it("cannot change, rename or delete their own role, the developer role, or one at their level", async () => {
    const { api } = await signedIn("rekha", "registrar");
    const level = await prisma.role.create({ data: { key: "deputy", name: "Deputy", permissions: { create: REGISTRAR.map((permissionKey) => ({ permissionKey })) } } });
    for (const id of [await roleId("registrar"), await roleId("dev"), level.id]) {
      expect((await api.put(`/api/roles/${id}/permissions`).send({ permissions: ["students.read"] })).status).toBe(403);
      expect((await api.patch(`/api/roles/${id}`).send({ name: "Renamed" })).status).toBe(403);
      expect((await api.delete(`/api/roles/${id}`)).status).toBe(403);
    }
    const reg = await prisma.role.findUniqueOrThrow({ where: { key: "registrar" }, include: { permissions: true } });
    expect(reg.name).toBe("Registrar");
    expect(reg.permissions.length).toBe(REGISTRAR.length);
  });

  it("cannot raise a lower role up to their level", async () => {
    const { api } = await signedIn("rekha", "registrar");
    const desk = (await api.post("/api/roles").send({ key: "front-desk", name: "Front desk", permissions: ["students.read"] })).body;
    expect((await api.put(`/api/roles/${desk.id}/permissions`).send({ permissions: REGISTRAR })).status).toBe(403);
    expect((await api.put(`/api/roles/${desk.id}/permissions`).send({ permissions: ["students.read", "setup.read"] })).status).toBe(200);
  });
});

describe("power only goes down", () => {
  it("someone in a role the registrar made can only make roles and accounts below that again", async () => {
    const { api: reg } = await signedIn("rekha", "registrar");
    const head = (await reg.post("/api/roles").send({ key: "office-head", name: "Office head", permissions: ["users.manage", "roles.manage", "students.read"] })).body;
    expect(head.id).toBeTruthy();
    expect((await reg.post("/api/users").send({ username: "omar", name: "Omar", roleId: head.id, password: pw("omar") })).status).toBe(201);
    const omar = await authed(app, "omar", pw("omar"));

    // Not their own level, not the registrar's, and not the registrar's account.
    expect((await omar.post("/api/roles").send({ key: "head-twin", name: "Twin", permissions: ["users.manage", "roles.manage", "students.read"] })).status).toBe(403);
    expect((await omar.post("/api/users").send({ username: "o2", name: "O2", roleId: head.id })).status).toBe(403);
    expect((await omar.post("/api/users").send({ username: "o3", name: "O3", roleId: await roleId("registrar") })).status).toBe(403);
    const rekha = (await prisma.user.findUniqueOrThrow({ where: { username: "rekha" } })).id;
    expect((await omar.post(`/api/users/${rekha}/reset-password`)).status).toBe(403);
    // Below them is fine.
    expect((await omar.post("/api/roles").send({ key: "viewer", name: "Viewer", permissions: ["students.read"] })).status).toBe(201);
  });
});
