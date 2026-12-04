import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { resetDomain, authed, prisma } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { college, studentClient } from "./studentFixture.js";
import { notify } from "../src/services/notifications.js";

const app = createApp();
beforeEach(resetDomain);

const cats = (body: { categories: { key: string }[] }) => body.categories.map((c) => c.key);

describe("Management › Notifications: the college's switches", () => {
  it("lists every kind with its switch for whoever holds notifications.manage", async () => {
    const dev = await authed(app);
    const res = await dev.get("/api/notifications/switches").expect(200);
    const kinds = res.body.categories.flatMap((c: { kinds: { kind: string; on: boolean }[] }) => c.kinds);
    expect(kinds.find((k: { kind: string }) => k.kind === "homework.posted")).toMatchObject({ on: true });
    expect(cats(res.body)).toContain("security");
  });

  it("switches a kind off, writes it to the audit log and it reaches nobody", async () => {
    const { users, sara } = await college(app);
    const dev = await authed(app);
    await dev.put("/api/notifications/switches/leave.approved").send({ on: false }).expect(200);
    const audit = await prisma.auditLog.findFirst({ where: { action: "notification_switch_changed" } });
    expect(audit?.targetId).toBe("leave.approved");
    await notify([users.sara.id], { kind: "leave.approved", title: "Leave approved" });
    expect((await sara.get("/api/notifications").expect(200)).body.unread).toBe(0);
    await dev.put("/api/notifications/switches/leave.approved").send({ on: true }).expect(200);
    await notify([users.sara.id], { kind: "leave.approved", title: "Leave approved" });
    expect((await sara.get("/api/notifications").expect(200)).body.unread).toBe(1);
  });

  it("refuses the switches to anyone without notifications.manage", async () => {
    const { office, sara } = await college(app);
    expect((await office.get("/api/notifications/switches")).status).toBe(403);
    expect((await office.put("/api/notifications/switches/homework.posted").send({ on: false })).status).toBe(403);
    expect((await sara.put("/api/notifications/switches/homework.posted").send({ on: false })).status).toBe(403);
    expect(await prisma.notificationSwitch.count()).toBe(0);
  });

  it("refuses a kind that does not exist and a body that is not on/off", async () => {
    const dev = await authed(app);
    expect((await dev.put("/api/notifications/switches/no.such").send({ on: false })).status).toBe(404);
    expect((await dev.put("/api/notifications/switches/homework.posted").send({ on: "no" })).status).toBe(422);
  });

  it("sign-in and security cannot be switched off for the college either", async () => {
    const dev = await authed(app);
    expect((await dev.put("/api/notifications/switches/faceLogin.clash").send({ on: false })).status).toBe(422);
  });

  it("a role manager who does not hold it cannot give it, not even to their own role", async () => {
    const { office } = await college(app);
    const dev = await authed(app);
    const keeper = (await dev.post("/api/roles").send({ key: "keeper", name: "Keeper", permissions: ["roles.manage", "users.manage"] }).expect(201)).body;
    const u = await prisma.user.findUniqueOrThrow({ where: { username: "office" } });
    await prisma.user.update({ where: { id: u.id }, data: { roleId: keeper.id } });
    const again = await authed(app, "office", "office12345");
    expect((await again.post("/api/roles").send({ key: "mine", name: "Mine", permissions: ["notifications.manage"] })).status).toBe(403);
    expect((await again.put(`/api/roles/${keeper.id}/permissions`).send({ permissions: ["roles.manage", "users.manage", "notifications.manage"] })).status).toBe(403);
    expect((await dev.post("/api/roles").send({ key: "bells", name: "Bells", permissions: ["notifications.manage"] })).status).toBe(201);
    void office;
  });
});

describe("Settings: a person's own categories", () => {
  it("a teacher sees only the categories that can reach a teacher, and can switch one off for themself", async () => {
    const { users, sara, rohan } = await college(app);
    const res = await sara.get("/api/notifications/kinds").expect(200);
    expect(cats(res.body)).toEqual(["notices", "leave", "messages", "security"]);
    expect(res.body.muted).toEqual([]);
    await sara.put("/api/notifications/mutes/leave").send({ muted: true }).expect(200);
    expect((await sara.get("/api/notifications/kinds")).body.muted).toEqual(["leave"]);
    await notify([users.sara.id, users.rohan.id], { kind: "cover.assigned", title: "Cover in 1 A" });
    expect((await sara.get("/api/notifications")).body.unread).toBe(0);
    expect((await rohan.get("/api/notifications")).body.unread).toBe(1);
    await sara.put("/api/notifications/mutes/leave").send({ muted: false }).expect(200);
    expect((await sara.get("/api/notifications/kinds")).body.muted).toEqual([]);
  });

  it("someone signed in as a teacher cannot switch the teacher's categories", async () => {
    const { users } = await college(app);
    const dev = await authed(app);
    const imp = (await dev.post(`/api/auth/impersonate/${users.sara.id}`).expect(200)).body.token as string;
    const res = await request(app).put("/api/notifications/mutes/leave").set("Authorization", `Bearer ${imp}`).send({ muted: true });
    expect(res.status).toBe(403);
    expect(await prisma.notificationMute.count()).toBe(0);
  });

  it("refuses to mute sign-in and security, or a category that does not exist", async () => {
    const { sara } = await college(app);
    expect((await sara.put("/api/notifications/mutes/security").send({ muted: true })).status).toBe(422);
    expect((await sara.put("/api/notifications/mutes/nothing").send({ muted: true })).status).toBe(404);
    expect(await prisma.notificationMute.count()).toBe(0);
  });

  it("a college switch shows in a person's list as off", async () => {
    const { sara } = await college(app);
    const dev = await authed(app);
    await dev.put("/api/notifications/switches/cover.assigned").send({ on: false }).expect(200);
    const leave = (await sara.get("/api/notifications/kinds")).body.categories.find((c: { key: string }) => c.key === "leave");
    expect(leave.kinds.find((k: { kind: string }) => k.kind === "cover.assigned").on).toBe(false);
  });
});

describe("a student's bell, in the students' area", () => {
  it("a student reads, marks read and switches categories through /api/student", async () => {
    const { asha } = await college(app);
    const s = await studentClient(app, asha.id);
    const user = await prisma.user.findFirstOrThrow({ where: { studentAccount: { studentId: asha.id } } });
    await notify([user.id], { kind: "homework.posted", title: "Homework in Maths" });
    const list = (await s.get("/api/student/notifications").expect(200)).body;
    expect(list.unread).toBe(1);
    await s.post(`/api/student/notifications/${list.items[0].id}/read`).expect(200);
    expect((await s.get("/api/student/notifications")).body.unread).toBe(0);
    const kinds = (await s.get("/api/student/notifications/kinds").expect(200)).body;
    expect(cats(kinds)).toEqual(["homework", "notices", "material", "attendance", "library", "messages"]);
    await s.put("/api/student/notifications/mutes/homework").send({ muted: true }).expect(200);
    await notify([user.id], { kind: "homework.posted", title: "Homework in C" });
    expect((await s.get("/api/student/notifications")).body.unread).toBe(0);
  });

  it("a student is still fenced out of the staff notification routes", async () => {
    const { asha } = await college(app);
    const s = await studentClient(app, asha.id);
    expect((await s.get("/api/notifications")).status).toBe(403);
    expect((await s.put("/api/notifications/switches/homework.posted").send({ on: false })).status).toBe(403);
  });

  it("staff viewing as a student see the bell but change nothing", async () => {
    const { asha } = await college(app);
    const s = await studentClient(app, asha.id);
    const user = await prisma.user.findFirstOrThrow({ where: { studentAccount: { studentId: asha.id } } });
    await notify([user.id], { kind: "homework.posted", title: "Homework in Maths" });
    const dev = await authed(app);
    const v = (await dev.post(`/api/student-accounts/${asha.id}/view-as`).expect(200)).body;
    const as = (r: request.Test) => r.set("Authorization", `Bearer ${v.token}`);
    const list = (await as(request(app).get("/api/student/notifications")).expect(200)).body;
    expect(list.unread).toBe(1);
    expect((await as(request(app).post("/api/student/notifications/read-all"))).status).toBe(403);
    expect((await as(request(app).post(`/api/student/notifications/${list.items[0].id}/read`))).status).toBe(403);
    expect((await as(request(app).put("/api/student/notifications/mutes/homework")).send({ muted: true })).status).toBe(403);
    expect((await s.get("/api/student/notifications")).body.unread).toBe(1);
    expect(await prisma.notificationMute.count()).toBe(0);
  });
});
