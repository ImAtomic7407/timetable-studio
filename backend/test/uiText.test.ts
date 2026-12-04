import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { resetDomain, authed, prisma, loginToken, pw } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { account } from "./weekFixture.js";
import { hashPassword } from "../src/auth/password.js";
import { resetPassword } from "../src/services/studentAccounts.js";
import { topicsFor } from "../src/services/live.js";
import { MAX_CHANGES } from "../src/services/uiText.js";

/**
 * The wording studio: someone with `ui.text` rewrites or hides a line of text on
 * any screen, and every app shows the new words. Only the words change: the
 * replacement is plain text, so no screen's behaviour can be changed from here.
 */
const app = createApp();
beforeEach(async () => {
  await resetDomain();
  await prisma.uiText.deleteMany();
});

const change = (o: Record<string, unknown> = {}) => ({ app: "office", place: "students", original: "Add a student to a class", text: "Add student", hidden: false, ...o });

async function withPassword(username: string, roleKey: string) {
  const u = await account(username, roleKey);
  await prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(pw(username)), mustChangePassword: false } });
  return u;
}

async function aStudent() {
  const stream = await prisma.stream.create({ data: { code: "BCA", name: "BCA" } });
  const section = await prisma.section.create({ data: { streamId: stream.id, yearNumber: 1, label: "A" } });
  return prisma.student.create({ data: { rollNo: "26BCA001", admissionYear: 2026, serial: 1, name: "Asha", sectionId: section.id } });
}

describe("the wording studio: saving and reading changes", () => {
  it("saves a change, and anyone, signed in or not, reads it back without who made it", async () => {
    const dev = await authed(app);
    const saved = (await dev.put("/api/ui-text").send(change()).expect(200)).body;
    expect(saved).toMatchObject({ app: "office", place: "students", original: "Add a student to a class", text: "Add student", hidden: false, version: 1 });
    const read = (await request(app).get("/api/ui-text").expect(200)).body;
    expect(read.changes).toHaveLength(1);
    expect(read.changes[0]).toEqual({ id: saved.id, app: "office", place: "students", original: "Add a student to a class", text: "Add student", hidden: false, version: 1 });
    expect(JSON.stringify(read)).not.toMatch(/updatedBy|dev/);
  });

  it("changes the same line again by its version, and refuses an out-of-date one", async () => {
    const dev = await authed(app);
    const first = (await dev.put("/api/ui-text").send(change()).expect(200)).body;
    const second = (await dev.put("/api/ui-text").send(change({ text: "New student", version: first.version })).expect(200)).body;
    expect(second).toMatchObject({ id: first.id, text: "New student", version: 2 });
    await dev.put("/api/ui-text").send(change({ text: "Old", version: first.version })).expect(409);
    // Saving the same line with no version while one is kept is refused too: someone may have changed it meanwhile.
    await dev.put("/api/ui-text").send(change({ text: "Blind" })).expect(409);
  });

  it("hides a line, and puts a line back as built by removing its change", async () => {
    const dev = await authed(app);
    const hid = (await dev.put("/api/ui-text").send(change({ text: null, hidden: true })).expect(200)).body;
    expect(hid).toMatchObject({ text: null, hidden: true });
    await dev.delete(`/api/ui-text/${hid.id}`).expect(200);
    expect((await request(app).get("/api/ui-text").expect(200)).body.changes).toEqual([]);
    await dev.delete(`/api/ui-text/${hid.id}`).expect(404);
  });

  it("keeps every change in the audit log with the words before and after", async () => {
    const dev = await authed(app);
    const a = (await dev.put("/api/ui-text").send(change()).expect(200)).body;
    await dev.put("/api/ui-text").send(change({ text: "New student", version: a.version })).expect(200);
    await dev.delete(`/api/ui-text/${a.id}`).expect(200);
    const rows = await prisma.auditLog.findMany({ where: { targetType: "uiText" }, orderBy: { createdAt: "asc" } });
    expect(rows.map((r) => r.action)).toEqual(["ui_text_changed", "ui_text_changed", "ui_text_removed"]);
    expect(rows[1]!.detail).toMatchObject({ original: "Add a student to a class", before: { text: "Add student" }, after: { text: "New student" } });
  });

  it("tells every open screen that the words changed", () => {
    expect(topicsFor("/api/ui-text")).toEqual(["ui-text"]);
    expect(topicsFor("/api/ui-text/abc")).toEqual(["ui-text"]);
  });
});

describe("the wording studio refuses", () => {
  it("anyone not signed in", async () => {
    await request(app).put("/api/ui-text").send(change()).expect(401);
  });

  it("staff without the permission, the registrar included", async () => {
    await withPassword("clerk", "registrar");
    const clerk = await authed(app, "clerk", pw("clerk"));
    await clerk.put("/api/ui-text").send(change()).expect(403);
    const dev = await authed(app);
    const kept = (await dev.put("/api/ui-text").send(change()).expect(200)).body;
    await clerk.delete(`/api/ui-text/${kept.id}`).expect(403);
  });

  it("a student's own sign-in", async () => {
    const s = await aStudent();
    const dev = await prisma.user.findUniqueOrThrow({ where: { username: "dev" } });
    const { username, password } = await resetPassword(dev.id, s.id);
    const token = await loginToken(app, username, password);
    await request(app).put("/api/ui-text").set("Authorization", `Bearer ${token}`).send(change({ app: "student" })).expect(403);
  });

  it("someone viewing as another person who does not hold the permission themselves", async () => {
    const role = await prisma.role.create({ data: { key: "asker", name: "Asker", permissions: { create: [{ permissionKey: "impersonate" }, { permissionKey: "users.manage" }, { permissionKey: "signin.face" }] } } });
    await withPassword("watcher", "registrar");
    await prisma.user.update({ where: { username: "watcher" }, data: { roleId: role.id } });
    const teacher = await withPassword("sara", "teacher");
    const watcher = await authed(app, "watcher", pw("watcher"));
    const as = await watcher.post(`/api/auth/impersonate/${teacher.id}`);
    expect(as.status).toBe(200);
    await request(app).put("/api/ui-text").set("Authorization", `Bearer ${as.body.token}`).send(change({ app: "teacher" })).expect(403);
    const me = (await request(app).get("/api/auth/me").set("Authorization", `Bearer ${as.body.token}`).expect(200)).body;
    expect(me.editsWords).toBe(false);
  });

  it("tells each screen whether the person at it may change the words", async () => {
    const dev = await authed(app);
    expect((await dev.get("/api/auth/me").expect(200)).body.editsWords).toBe(true);
    await withPassword("clerk", "registrar");
    const clerk = await authed(app, "clerk", pw("clerk"));
    expect((await clerk.get("/api/auth/me").expect(200)).body.editsWords).toBe(false);
    const teacher = await withPassword("sara", "teacher");
    const as = (await dev.post(`/api/auth/impersonate/${teacher.id}`).expect(200)).body;
    expect((await request(app).get("/api/auth/me").set("Authorization", `Bearer ${as.token}`).expect(200)).body.editsWords).toBe(true);
  });

  it("but lets the developer save while viewing the teacher's or the student's app as someone", async () => {
    const teacher = await withPassword("sara", "teacher");
    const dev = await authed(app);
    const as = (await dev.post(`/api/auth/impersonate/${teacher.id}`).expect(200)).body;
    await request(app).put("/api/ui-text").set("Authorization", `Bearer ${as.token}`).send(change({ app: "teacher", place: "today" })).expect(200);
    const s = await aStudent();
    const v = (await dev.post(`/api/student-accounts/${s.id}/view-as`).expect(200)).body;
    await request(app).put("/api/ui-text").set("Authorization", `Bearer ${v.token}`).send(change({ app: "student", place: "*" })).expect(200);
  });

  it("a registrar who manages roles giving the permission to a role", async () => {
    await withPassword("clerk", "registrar");
    const clerk = await authed(app, "clerk", pw("clerk"));
    const made = await clerk.post("/api/roles").send({ key: "writer", name: "Writer", permissions: ["ui.text"] });
    expect(made.status).toBe(403);
  });

  it.each([
    ["an unknown app", { app: "kiosk" }],
    ["a place with odd characters", { place: "../students" }],
    ["an empty line", { original: "   " }],
    ["a line longer than 300 characters", { original: "x".repeat(301) }],
    ["new words longer than 300 characters", { text: "y".repeat(301) }],
    ["control characters", { text: "Add\u0000student" }],
    ["a line break", { text: "Add\nstudent" }],
    ["nothing to change", { text: null, hidden: false }],
    ["empty new words that do not hide the line", { text: "", hidden: false }],
    ["new words the same as the old", { text: "Add a student to a class" }],
    ["unknown fields", { html: "<b>x</b>" }],
  ])("%s", async (_name, o) => {
    const dev = await authed(app);
    await dev.put("/api/ui-text").send(change(o)).expect(422);
  });

  it(`more than ${MAX_CHANGES} changes in all`, async () => {
    await prisma.uiText.createMany({ data: Array.from({ length: MAX_CHANGES }, (_, i) => ({ app: "office", place: "*", original: `line ${i}`, text: `new ${i}` })) });
    const dev = await authed(app);
    await dev.put("/api/ui-text").send(change()).expect(422);
  });
});
