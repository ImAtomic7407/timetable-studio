import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import request from "supertest";
import { resetDomain, authed, prisma, teacherFields, pw } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { resetPasswordAttempts } from "../src/http/routes/auth.js";
import { college } from "./studentFixture.js";
import { makePass } from "../src/services/studentPass.js";
import { resetPassword } from "../src/services/studentAccounts.js";
import { recent } from "../src/log/logger.js";

const app = createApp();
beforeEach(async () => {
  resetPasswordAttempts();
  await resetDomain();
});

/** Look up a seeded default role's id by its key. */
async function roleId(key: string): Promise<string> {
  const r = await prisma.role.findUniqueOrThrow({ where: { key } });
  return r.id;
}

/** Create a user in a given role via the API (as dev) and return its id. */
async function makeUser(devToken: string, username: string, key: string) {
  const res = await request(app).post("/api/users").set("Authorization", `Bearer ${devToken}`)
    .send({ username, name: username, password: pw(username), roleId: await roleId(key), ...(await teacherFields(key, username)) });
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

  it("refuses an oversized password at sign-in before any hashing is done", async () => {
    const res = await request(app).post("/api/auth/login").send({ username: "dev", password: "z".repeat(5000) });
    expect(res.status).toBe(422);
  });

  it("rejects an unknown user with the same vague 401", async () => {
    const res = await request(app).post("/api/auth/login").send({ username: "ghost", password: "x" });
    expect(res.status).toBe(401);
    expect(res.body.error.message).toMatch(/invalid username or password/i);
  });

  it("takes the username in any case and with stray spaces (a roll number is printed in capitals)", async () => {
    const res = await request(app).post("/api/auth/login").send({ username: "  DEV ", password: "dev123" });
    expect(res.status).toBe(200);
    expect(res.body.user.username).toBe("dev");
  });

  it("still refuses a wrong password when the username is typed in capitals, with the same vague 401", async () => {
    const res = await request(app).post("/api/auth/login").send({ username: "DEV", password: "nope" });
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
    const reg = await authed(app, "reg", pw("reg"));

    expect((await reg.get("/api/streams")).status).toBe(200); // setup.read
    const write = await reg.post("/api/streams").send({ code: "X", name: "X" });
    expect(write.status).toBe(403); // no streams.write
    expect(write.body.error.code).toBe("forbidden");
  });

  it("gives a bare teacher neither read nor write of setup", async () => {
    const dev = await authed(app);
    await makeUser(dev.token, "teach", "teacher");
    const teach = await authed(app, "teach", pw("teach"));
    expect((await teach.get("/api/streams")).status).toBe(403);
    // ...but the catalog is open to any signed-in user.
    expect((await teach.get("/api/catalog/period-slots")).status).toBe(200);
  });

  it("blocks non-admins from user and role management", async () => {
    const dev = await authed(app);
    await makeUser(dev.token, "teach2", "teacher");
    const teach = await authed(app, "teach2", pw("teach2"));
    expect((await teach.get("/api/users")).status).toBe(403);
    expect((await teach.get("/api/roles")).status).toBe(403);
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

    const uid = await dev.post("/api/users").send({ username: "keeper", name: "Keeper", password: pw("keeper"), roleId: rk.id });
    expect(uid.status).toBe(201);
    const keeper = await authed(app, "keeper", pw("keeper"));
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
  it("refuses to switch off your own account", async () => {
    const dev = await authed(app);
    const me = await dev.get("/api/auth/me");
    const res = await dev.post(`/api/users/${me.body.user.id}/deactivate`);
    expect(res.status).toBe(403);
    expect(res.body.error.message).toMatch(/your own account/i);
    const viaEdit = await dev.patch(`/api/users/${me.body.user.id}`).send({ isActive: false });
    expect(viaEdit.status).toBe(403);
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

const ONE_TIME = /^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/;
const signIn = (username: string, password: string) => request(app).post("/api/auth/login").send({ username, password });
const as = (token: string) => ({
  get: (u: string) => request(app).get(u).set("Authorization", `Bearer ${token}`),
  post: (u: string) => request(app).post(u).set("Authorization", `Bearer ${token}`),
});

describe("password reset", () => {
  it("hands out a one-time password nobody can guess, and kills the target's sessions", async () => {
    const dev = await authed(app);
    const uid = await makeUser(dev.token, "reg", "registrar");
    const reg = await authed(app, "reg", pw("reg"));
    expect((await reg.get("/api/streams")).status).toBe(200);

    const reset = await dev.post(`/api/users/${uid}/reset-password`);
    expect(reset.status).toBe(200);
    expect(reset.body.password).toMatch(ONE_TIME);
    expect(reset.body.password).not.toBe("reg123");
    // reg's old session is dead, and so is the old password.
    expect((await reg.get("/api/streams")).status).toBe(401);
    expect((await signIn("reg", pw("reg"))).status).toBe(401);

    // The one-time password signs in, but to nothing except choosing a new one.
    const first = await signIn("reg", reset.body.password);
    expect(first.status).toBe(200);
    expect(first.body.user.mustChangePassword).toBe(true);
    const t = as(first.body.token);
    const blocked = await t.get("/api/streams");
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe("must_change_password");
    expect((await t.get("/api/users")).status).toBe(403);
    expect((await t.get("/api/auth/me")).body.user.mustChangePassword).toBe(true);

    const changed = await t.post("/api/auth/me/password").send({ current: reset.body.password, next: "reg-own-choice" });
    expect(changed.status).toBe(204);
    expect((await t.get("/api/streams")).status).toBe(200);
    expect((await t.get("/api/auth/me")).body.user.mustChangePassword).toBe(false);
  });

  it("gives a new account a one-time password when none is chosen, and makes them change it", async () => {
    const dev = await authed(app);
    const made = await dev.post("/api/users").send({ username: "clerk", name: "Clerk", roleId: await roleId("registrar") });
    expect(made.status).toBe(201);
    expect(made.body.firstPassword).toMatch(ONE_TIME);
    expect((await signIn("clerk", "clerk123")).status).toBe(401);
    const first = await signIn("clerk", made.body.firstPassword);
    expect(first.body.user.mustChangePassword).toBe(true);
    expect((await as(first.body.token).get("/api/streams")).status).toBe(403);
    // A password the office chose is also only a first password.
    const chosen = await dev.post("/api/users").send({ username: "clerk2", name: "Clerk", roleId: await roleId("registrar"), password: "office-picked-1" });
    expect(chosen.body.firstPassword).toBeUndefined();
    expect((await signIn("clerk2", "office-picked-1")).body.user.mustChangePassword).toBe(true);
  });

  it("refuses a short first password from the office", async () => {
    const dev = await authed(app);
    const res = await dev.post("/api/users").send({ username: "clerk", name: "Clerk", roleId: await roleId("registrar"), password: "clerk1" });
    expect(res.status).toBe(422);
  });

  it("refuses a first password longer than the 72 bytes a password can hold", async () => {
    const dev = await authed(app);
    const res = await dev.post("/api/users").send({ username: "clerk", name: "Clerk", roleId: await roleId("registrar"), password: "y".repeat(80) });
    expect(res.status).toBe(422);
    expect(await prisma.user.count({ where: { username: "clerk" } })).toBe(0);
  });
});

describe("guessable passwords", () => {
  it("whoever signs in with the old <username>123 pattern must change it before anything else", async () => {
    const res = await signIn("dev", "dev123");
    expect(res.status).toBe(200);
    expect(res.body.user.mustChangePassword).toBe(true);
    const t = as(res.body.token);
    expect((await t.get("/api/users")).status).toBe(403);
    expect((await t.post("/api/auth/impersonate/x")).status).toBe(403);
    expect((await t.get("/api/auth/me")).status).toBe(200);
    // They cannot keep the pattern, or pick something short.
    expect((await t.post("/api/auth/me/password").send({ current: "dev123", next: "dev123" })).status).toBe(422);
    expect((await t.post("/api/auth/me/password").send({ current: "dev123", next: "short" })).status).toBe(422);
    // bcrypt would quietly ignore everything past 72 bytes, so a longer password is refused, not cut.
    expect((await t.post("/api/auth/me/password").send({ current: "dev123", next: "x".repeat(73) })).status).toBe(422);
    expect((await t.post("/api/auth/me/password").send({ current: "dev123", next: "अ".repeat(25) })).status).toBe(422);
    expect((await t.post("/api/auth/me/password").send({ current: "dev123", next: "        " })).status).toBe(422);
    expect((await t.post("/api/auth/me/password").send({ current: "dev123", next: "a-real-password" })).status).toBe(204);
    expect((await t.get("/api/users")).status).toBe(200);
    // Once changed, the pattern no longer opens the account at all.
    expect((await signIn("dev", "dev123")).status).toBe(401);
  });

  it("nobody can change to their own <username>123 later either", async () => {
    const dev = await authed(app);
    await makeUser(dev.token, "reg", "registrar");
    const reg = await authed(app, "reg", pw("reg"));
    expect((await reg.post("/api/auth/me/password").send({ current: pw("reg"), next: "reg123" })).status).toBe(422);
  });

  it("holds back one address after 10 wrong tries across accounts, even when the next one is right", async () => {
    for (let i = 0; i < 10; i++) expect((await signIn(i % 2 ? "registrar" : `guess-${i}`, `wrong-${i}`)).status).toBe(401);
    const blocked = await signIn("dev", "dev123");
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("rate_limited");
    resetPasswordAttempts();
    expect((await signIn("dev", "dev123")).status).toBe(200);
  });

  it("after five wrong passwords the account waits, the right password included, and is told how long", async () => {
    for (let i = 0; i < 5; i++) expect((await signIn("dev", `wrong-${i}`)).status).toBe(401);
    const blocked = await signIn("dev", "dev123");
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("rate_limited");
    expect(blocked.body.error.retryAfter).toBe(15);
    expect(blocked.headers["retry-after"]).toBe("15");
    expect(blocked.body.error.message).toContain("15 seconds");
    expect(blocked.body.token).toBeUndefined();
    // Another account is not held back by it.
    expect((await signIn("nobody-here", "x")).status).toBe(401);
  });

  it("a right password clears the count, so the owner is not punished for earlier slips", async () => {
    for (let i = 0; i < 4; i++) expect((await signIn("dev", `wrong-${i}`)).status).toBe(401);
    expect((await signIn("dev", "dev123")).status).toBe(200);
    for (let i = 0; i < 4; i++) expect((await signIn("dev", `again-${i}`)).status).toBe(401);
    expect((await signIn("dev", "dev123")).status).toBe(200);
  });

  it("does not count good sign-ins against anyone", async () => {
    for (let i = 0; i < 12; i++) expect((await signIn("dev", "dev123")).status).toBe(200);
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

  it("refuses to make a sign-in card for the person being viewed as, and leaves their card working", async () => {
    const dev = await authed(app);
    const uid = await makeUser(dev.token, "reg", "registrar");
    const theirs = (await dev.post(`/api/users/${uid}/qr`).expect(200)).body;
    const imp = (await dev.post(`/api/auth/impersonate/${uid}`).expect(200)).body.token as string;

    const res = await request(app).post("/api/auth/me/qr").set("Authorization", `Bearer ${imp}`);
    expect(res.status).toBe(403);
    expect(res.body.card).toBeUndefined();
    expect(res.body.payload).toBeUndefined();
    // Their own card still signs them in: nothing was replaced.
    expect((await request(app).post("/api/auth/qr-login").send({ code: theirs.payload })).status).toBe(200);
    expect(await prisma.qrCredential.count({ where: { userId: uid } })).toBe(1);
  });

  it("the users list carries each teacher's code, so View as finds their week", async () => {
    const dev = await authed(app);
    const teacher = await prisma.teacher.upsert({ where: { employeeCode: "SARA" }, create: { employeeCode: "SARA", name: "Sara" }, update: {} });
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
    const reg = await authed(app, "reg", pw("reg"));
    const target = await prisma.user.findFirstOrThrow({ where: { username: "dev" } });
    expect((await reg.post(`/api/auth/impersonate/${target.id}`)).status).toBe(403);
  });
});

describe("light or dark, kept on the account", () => {
  it("starts on auto, and a choice comes back on every sign-in", async () => {
    const dev = await authed(app);
    await prisma.user.update({ where: { username: "dev" }, data: { theme: "auto" } });
    expect((await dev.get("/api/auth/me")).body.user.theme).toBe("auto");
    const set = await dev.put("/api/auth/me/theme").send({ theme: "dark" });
    expect(set.status).toBe(200);
    expect(set.body).toEqual({ theme: "dark" });
    const again = await request(app).post("/api/auth/login").send({ username: "dev", password: "dev123" });
    expect(again.body.user.theme).toBe("dark");
  });

  it("refuses anything but light, dark or auto", async () => {
    const dev = await authed(app);
    const before = (await dev.get("/api/auth/me")).body.user.theme;
    for (const theme of ["blue", "", 1, null]) {
      expect((await dev.put("/api/auth/me/theme").send({ theme })).status).toBe(422);
    }
    expect((await dev.get("/api/auth/me")).body.user.theme).toBe(before);
  });

  it("needs a sign-in", async () => {
    expect((await request(app).put("/api/auth/me/theme").send({ theme: "dark" })).status).toBe(401);
  });

  it("is not changed for someone while viewing as them", async () => {
    const dev = await authed(app);
    const uid = await makeUser(dev.token, "reg", "registrar");
    const imp = await dev.post(`/api/auth/impersonate/${uid}`);
    const res = await request(app).put("/api/auth/me/theme").set("Authorization", `Bearer ${imp.body.token}`).send({ theme: "dark" });
    expect(res.status).toBe(403);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: uid } })).theme).toBe("light");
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

describe("birth date check", () => {
  const PHONE = "P".repeat(22);
  const OTHER = "Q".repeat(22);
  const sha = (id: string) => createHash("sha256").update(id).digest("hex");
  const DAY = 24 * 60 * 60 * 1000;

  /** Asha with a sign-in and a date of birth on file (or none). */
  async function asha(dob: string | null = "2006-12-31") {
    const c = await college(app);
    const dev = await prisma.user.findUniqueOrThrow({ where: { username: "dev" } });
    const { username, password } = await resetPassword(dev.id, c.asha.id);
    if (dob) await prisma.student.update({ where: { id: c.asha.id }, data: { dateOfBirth: new Date(`${dob}T00:00:00.000Z`) } });
    const user = await prisma.user.findUniqueOrThrow({ where: { username } });
    const student = await prisma.student.findUniqueOrThrow({ where: { id: c.asha.id } });
    return { c, username, password, user, student };
  }
  const login = (username: string, password: string, device?: string, extra: object = {}) => {
    const r = request(app).post("/api/auth/login");
    return (device ? r.set("X-Device-Id", device) : r).send({ username, password, ...extra });
  };
  const confirm = (challenge: string, birthDate: string, device?: string) => {
    const r = request(app).post("/api/auth/confirm-birth");
    return (device ? r.set("X-Device-Id", device) : r).send({ challenge, birthDate });
  };
  const known = (userId: string, device: string) => prisma.knownDevice.findUnique({ where: { userId_deviceHash: { userId, deviceHash: sha(device) } } });
  const sessions = (userId: string) => prisma.session.findMany({ where: { userId } });

  it("asks a student with a date on file on a new device, and makes no session yet", async () => {
    const a = await asha();
    const res = await login(a.username, a.password, PHONE).expect(200);
    expect(res.body.needsBirthDate).toBe(true);
    expect(typeof res.body.challenge).toBe("string");
    expect(res.body.name).toBe("Asha Kumari");
    expect(res.body.token).toBeUndefined();
    expect(await sessions(a.user.id)).toHaveLength(0);
    expect(await known(a.user.id, PHONE)).toBeNull();
    expect(JSON.stringify(res.body)).not.toContain("2006");
  });

  for (const day of ["2006-01-01", "2006-12-31"]) {
    it(`the right date (${day}) opens a 7-day session, the device is remembered, and the next sign-in goes straight in`, async () => {
      const a = await asha(day);
      const ask = (await login(a.username, a.password, PHONE).expect(200)).body;
      const ok = await confirm(ask.challenge, day, PHONE).expect(200);
      expect(ok.body.token).toBeTruthy();
      expect(ok.body.user.username).toBe(a.username);
      expect(JSON.stringify(ok.body)).not.toContain(day);
      const [s] = await sessions(a.user.id);
      expect(Math.abs(s.expiresAt.getTime() - (Date.now() + 7 * DAY))).toBeLessThan(60_000);
      expect(s.deviceHash).toBe(sha(PHONE));
      expect(await known(a.user.id, PHONE)).not.toBeNull();
      const again = await login(a.username, a.password, PHONE).expect(200);
      expect(again.body.token).toBeTruthy();
      expect(again.body.needsBirthDate).toBeUndefined();
      // A different device is new again.
      expect((await login(a.username, a.password, OTHER).expect(200)).body.needsBirthDate).toBe(true);
    });
  }

  it("birthCheck: true asks again even on a known device", async () => {
    const a = await asha();
    const ask = (await login(a.username, a.password, PHONE).expect(200)).body;
    await confirm(ask.challenge, "2006-12-31", PHONE).expect(200);
    expect((await login(a.username, a.password, PHONE, { birthCheck: true }).expect(200)).body.needsBirthDate).toBe(true);
  });

  it("a wrong date is 401 with the wrong-password words, and kills the challenge", async () => {
    const a = await asha();
    const wrongPassword = await login(a.username, "not-the-password", PHONE).expect(401);
    const ask = (await login(a.username, a.password, PHONE).expect(200)).body;
    const bad = await confirm(ask.challenge, "2006-12-30", PHONE).expect(401);
    expect(bad.body.error.message).toBe(wrongPassword.body.error.message);
    // The same challenge is dead, even with the right date.
    await confirm(ask.challenge, "2006-12-31", PHONE).expect(401);
    expect(await sessions(a.user.id)).toHaveLength(0);
    expect(await known(a.user.id, PHONE)).toBeNull();
  });

  it("wrong dates count in the same wait as wrong passwords, and a right password does not wipe them", async () => {
    const a = await asha();
    for (let i = 0; i < 5; i++) {
      const ask = (await login(a.username, a.password, PHONE).expect(200)).body;
      await confirm(ask.challenge, "1999-01-01", PHONE).expect(401);
    }
    const waiting = await login(a.username, a.password, PHONE).expect(429);
    expect(waiting.body.error.code).toBe("rate_limited");
  });

  it("a challenge works once, and not after five minutes", async () => {
    const a = await asha();
    const ask = (await login(a.username, a.password, PHONE).expect(200)).body;
    await confirm(ask.challenge, "2006-12-31", PHONE).expect(200);
    await confirm(ask.challenge, "2006-12-31", PHONE).expect(401);

    const late = (await login(a.username, a.password, OTHER).expect(200)).body;
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(Date.now() + 5 * 60_000 + 1000);
      await confirm(late.challenge, "2006-12-31", OTHER).expect(401);
    } finally { vi.useRealTimers(); }
  });

  it("a challenge cannot be used from another device, nor made up", async () => {
    const a = await asha();
    const ask = (await login(a.username, a.password, PHONE).expect(200)).body;
    await confirm(ask.challenge, "2006-12-31", OTHER).expect(401);
    await confirm("x".repeat(43), "2006-12-31", PHONE).expect(401);
  });

  it("a student with no date on file goes straight in, and the device is remembered", async () => {
    const a = await asha(null);
    const res = await login(a.username, a.password, PHONE).expect(200);
    expect(res.body.token).toBeTruthy();
    expect(res.body.needsBirthDate).toBeUndefined();
    expect(await known(a.user.id, PHONE)).not.toBeNull();
    expect(await sessions(a.user.id)).toHaveLength(1);
  });

  it("without a device id the student is asked every time and nothing is remembered", async () => {
    const a = await asha();
    expect((await login(a.username, a.password).expect(200)).body.needsBirthDate).toBe(true);
    // A badly made id counts as none.
    expect((await login(a.username, a.password, "short").expect(200)).body.needsBirthDate).toBe(true);
    expect((await login(a.username, a.password, "bad id with spaces and more than enough length").expect(200)).body.needsBirthDate).toBe(true);
    expect(await prisma.knownDevice.count()).toBe(0);
  });

  it("teachers and staff are never asked, and a teacher session stays 30 days", async () => {
    const c = await college(app);
    const t = await login("sara", "sara12345", PHONE, { birthCheck: true }).expect(200);
    expect(t.body.token).toBeTruthy();
    expect(t.body.needsBirthDate).toBeUndefined();
    const [s] = await sessions(c.users.sara.id);
    expect(Math.abs(s.expiresAt.getTime() - (Date.now() + 30 * DAY))).toBeLessThan(60_000);
    expect((await login("office", "office12345", PHONE, { birthCheck: true }).expect(200)).body.token).toBeTruthy();
    expect((await login("dev", "dev123", PHONE, { birthCheck: true }).expect(200)).body.token).toBeTruthy();
  });

  it("a card on a new device asks too, and confirming gives a card session of 7 days", async () => {
    const a = await asha();
    const code = makePass(a.student.rollNo, a.student.codeIssue);
    const ask = (await request(app).post("/api/auth/qr-login").set("X-Device-Id", PHONE).send({ code }).expect(200)).body;
    expect(ask.needsBirthDate).toBe(true);
    expect(ask.token).toBeUndefined();
    const ok = await confirm(ask.challenge, "2006-12-31", PHONE).expect(200);
    expect(ok.body.token).toBeTruthy();
    const [s] = await sessions(ok.body.user.id);
    expect(s.method).toBe("card");
    expect(Math.abs(s.expiresAt.getTime() - (Date.now() + 7 * DAY))).toBeLessThan(60_000);
    // Known now: the card goes straight in, unless asked to check.
    expect((await request(app).post("/api/auth/qr-login").set("X-Device-Id", PHONE).send({ code }).expect(200)).body.token).toBeTruthy();
    expect((await request(app).post("/api/auth/qr-login").set("X-Device-Id", PHONE).send({ code, birthCheck: true }).expect(200)).body.needsBirthDate).toBe(true);
  });

  it("a wrong date after a card is refused, and no session is made", async () => {
    const a = await asha();
    const code = makePass(a.student.rollNo, a.student.codeIssue);
    const ask = (await request(app).post("/api/auth/qr-login").set("X-Device-Id", PHONE).send({ code }).expect(200)).body;
    await confirm(ask.challenge, "2000-02-02", PHONE).expect(401);
    expect(await sessions(a.user.id)).toHaveLength(0);
  });

  it("the date is never in a reply, the audit trail or the logs", async () => {
    const a = await asha("2006-12-31");
    const ask = (await login(a.username, a.password, PHONE).expect(200)).body;
    await confirm(ask.challenge, "2006-12-30", PHONE).expect(401);
    const ask2 = (await login(a.username, a.password, PHONE).expect(200)).body;
    const ok = await confirm(ask2.challenge, "2006-12-31", PHONE).expect(200);
    expect(JSON.stringify(ok.body)).not.toMatch(/2006/);
    expect(JSON.stringify(await prisma.auditLog.findMany())).not.toMatch(/2006-12/);
    expect(JSON.stringify(recent())).not.toMatch(/2006-12/);
  });
});
