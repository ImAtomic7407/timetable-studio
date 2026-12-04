import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { resetDomain, authed, loginToken, prisma } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { account, mon, publishSmallWeek, MONDAY } from "./weekFixture.js";
import { dayView, markByHand } from "../src/services/attendance.js";
import { addLeave, cancelLeave, decideLeave, listLeave, myLeave, requestLeave } from "../src/services/leave.js";
import { listFor } from "../src/services/notifications.js";

const app = createApp();
/** Saturday before the week under test. */
const SAT = new Date(2026, 8, 19, 10, 0);

beforeEach(async () => {
  await resetDomain();
  await publishSmallWeek();
});

const kinds = async (userId: string) => (await listFor(userId)).items.map((n) => `${n.kind}${n.read ? "" : "*"}`);

describe("leave", () => {
  it("a teacher's request waits for the registrar, who approves it; attendance then shows them on leave", async () => {
    const sara = await account("sara", "teacher", "SARA");
    const reg = await account("reg", "registrar");

    const asked = await requestLeave({ fromDate: MONDAY, reason: "Wedding" }, sara.id, SAT);
    expect(asked).toMatchObject({ status: "pending", teacherKey: "ms-sara", part: "full", askedByTeacher: true });
    // Every leave approver is told (the registrar and the dev), unread.
    expect(await kinds(reg.id)).toEqual(["leave.requested*"]);
    expect((await listFor(reg.id)).items[0].title).toBe("Ms. Sara asks for leave on 21 Sep");

    // Not on leave until approved.
    expect((await dayView(MONDAY, mon(8, 0))).teachers.find((t) => t.key === "ms-sara")!.status).toBe("not_in");

    const ok = await decideLeave(asked.id, { approve: true }, reg.id, SAT);
    expect(ok).toMatchObject({ status: "approved", decidedBy: "Reg" });
    expect(await kinds(sara.id)).toEqual(["leave.approved*"]);
    // Answered: no longer waiting for any approver, the dev included.
    const dev = await prisma.user.findUniqueOrThrow({ where: { username: "dev" } });
    expect(await kinds(reg.id)).toEqual(["leave.requested"]);
    expect(await kinds(dev.id)).toEqual(["leave.requested"]);

    const view = await dayView(MONDAY, mon(8, 0));
    expect(view.teachers.find((t) => t.key === "ms-sara")).toMatchObject({ status: "on_leave", leave: "full" });
    expect(view.needsCover.filter((c) => c.teacherKey === "ms-sara").map((c) => `${c.period}:${c.reason}`)).toEqual(["1:on_leave", "3:on_leave"]);

    await expect(decideLeave(asked.id, { approve: false }, reg.id, SAT)).rejects.toMatchObject({ status: 409 });
    expect(await prisma.auditLog.count({ where: { action: { startsWith: "leave." } } })).toBe(2);
  });

  it("half a day covers only that half; the teacher is expected for the other", async () => {
    const reg = await account("reg", "registrar");
    await addLeave({ teacherKey: "ms-sara", fromDate: MONDAY, part: "first_half" }, reg.id, SAT);
    await addLeave({ teacherKey: "mr-rohan", fromDate: MONDAY, part: "second_half" }, reg.id, SAT);

    let view = await dayView(MONDAY, mon(8, 0));
    // Morning off: on leave until she comes in. Afternoon off: expected in the morning.
    expect(view.teachers.find((t) => t.key === "ms-sara")).toMatchObject({ status: "on_leave", leave: "first_half" });
    expect(view.teachers.find((t) => t.key === "mr-rohan")).toMatchObject({ status: "not_in", leave: "second_half" });
    expect(view.needsCover.map((c) => `${c.teacherKey}:${c.period}:${c.reason}`)).toEqual([
      "ms-sara:1:on_leave",
      "mr-rohan:2:not_in",
      "ms-sara:3:not_in",
    ]);

    // She arrives after lunch: only her morning class is still owed.
    view = await markByHand({ teacherKey: "ms-sara", at: "11:30" }, undefined, mon(11, 30));
    expect(view.needsCover.filter((c) => c.teacherKey === "ms-sara").map((c) => c.period)).toEqual([1]);
  });

  it("refuses overlapping leave, a half day spread over days, and a teacher's request for the past", async () => {
    const sara = await account("sara", "teacher", "SARA");
    const reg = await account("reg", "registrar");
    await addLeave({ teacherKey: "ms-sara", fromDate: MONDAY, toDate: "2026-09-23" }, reg.id, SAT);

    await expect(requestLeave({ fromDate: "2026-09-23" }, sara.id, SAT)).rejects.toMatchObject({ status: 409 });
    await expect(requestLeave({ fromDate: "2026-09-24", toDate: "2026-09-25", part: "first_half" }, sara.id, SAT))
      .rejects.toMatchObject({ status: 422 });
    await expect(requestLeave({ fromDate: "2026-09-18" }, sara.id, SAT)).rejects.toMatchObject({ status: 422 });

    // A morning and an afternoon of the same day sit side by side.
    await requestLeave({ fromDate: "2026-09-24", part: "first_half" }, sara.id, SAT);
    await requestLeave({ fromDate: "2026-09-24", part: "second_half" }, sara.id, SAT);
    await expect(requestLeave({ fromDate: "2026-09-24" }, sara.id, SAT)).rejects.toMatchObject({ status: 409 });
    expect((await myLeave(sara.id, SAT)).leave).toHaveLength(3);
  });

  it("tells the teacher when leave is added for them, declined, or cancelled by the registrar", async () => {
    const sara = await account("sara", "teacher", "SARA");
    const reg = await account("reg", "registrar");

    const added = await addLeave({ teacherKey: "ms-sara", fromDate: "2026-09-28" }, reg.id, SAT);
    expect(added).toMatchObject({ status: "approved", askedByTeacher: false });
    const asked = await requestLeave({ fromDate: "2026-09-30", reason: "Doctor" }, sara.id, SAT);
    const no = await decideLeave(asked.id, { approve: false, note: "Exams that week" }, reg.id, SAT);
    expect(no).toMatchObject({ status: "declined", decisionNote: "Exams that week" });
    await cancelLeave(added.id, { userId: reg.id, canApprove: true }, SAT);

    expect(await kinds(sara.id)).toEqual(["leave.cancelled*", "leave.declined*", "leave.added*"]);
    expect((await listLeave({}, SAT)).leave.map((l) => l.status)).toEqual(["cancelled", "declined"]);
  });

  it("lets a teacher withdraw only their own waiting request; approved leave is the office's to cancel", async () => {
    const sara = await account("sara", "teacher", "SARA");
    const rohan = await account("rohan", "teacher", "ROHAN");
    const reg = await account("reg", "registrar");
    const waiting = await requestLeave({ fromDate: MONDAY }, sara.id, SAT);
    await expect(cancelLeave(waiting.id, { userId: rohan.id, canApprove: false }, SAT)).rejects.toMatchObject({ status: 404 });
    expect((await cancelLeave(waiting.id, { userId: sara.id, canApprove: false }, SAT)).status).toBe("cancelled");

    const asked = await requestLeave({ fromDate: MONDAY }, sara.id, SAT);
    await decideLeave(asked.id, { approve: true }, reg.id, SAT);
    await expect(cancelLeave(asked.id, { userId: sara.id, canApprove: false }, SAT)).rejects.toMatchObject({ status: 409 });
    const gone = await cancelLeave(asked.id, { userId: reg.id, canApprove: true }, SAT);
    expect(gone.status).toBe("cancelled");
    expect((await kinds(sara.id))[0]).toBe("leave.cancelled*");
    // Over and done: an ended leave can't be cancelled.
    const past = await addLeave({ teacherKey: "ms-sara", fromDate: "2026-09-10" }, reg.id, SAT);
    await expect(cancelLeave(past.id, { userId: reg.id, canApprove: true }, SAT)).rejects.toMatchObject({ status: 409 });
  });

  it("over HTTP: teachers ask, the registrar answers, and each reads their own notifications", async () => {
    const dev = await authed(app);
    const registrar = await prisma.role.findUniqueOrThrow({ where: { key: "registrar" } });
    await dev.post("/api/users").send({ username: "reg", name: "Reg", roleId: registrar.id, password: "reg12345" });
    const teacher = await prisma.teacher.upsert({ where: { employeeCode: "SARA" }, create: { employeeCode: "SARA", name: "Sara" }, update: {} });
    const tRole = await prisma.role.findUniqueOrThrow({ where: { key: "teacher" } });
    await dev.post("/api/users").send({ username: "sara", name: "Sara", roleId: tRole.id, password: "sara1234", teacherId: teacher.id });
    const reg = await loginToken(app, "reg", "reg12345");
    const tea = await loginToken(app, "sara", "sara1234");
    const as = (t: string) => (r: request.Test) => r.set("Authorization", `Bearer ${t}`);

    expect((await as(tea)(request(app).get("/api/leave"))).status).toBe(403);
    expect((await as(reg)(request(app).post("/api/leave/mine").send({ fromDate: "2099-01-05" }))).status).toBe(403);

    const mine = await as(tea)(request(app).get("/api/leave/mine"));
    expect(mine.body.teacher).toEqual({ key: "ms-sara", name: "Ms. Sara" });
    const asked = await as(tea)(request(app).post("/api/leave/mine").send({ fromDate: "2099-01-05", part: "second_half" }));
    expect(asked.status).toBe(201);

    const bell = await as(reg)(request(app).get("/api/notifications"));
    expect(bell.body.unread).toBe(1);
    const decided = await as(reg)(request(app).post(`/api/leave/${asked.body.id}/decision`).send({ approve: true }));
    expect(decided.body.status).toBe("approved");

    const hers = await as(tea)(request(app).get("/api/notifications"));
    expect(hers.body).toMatchObject({ unread: 1, items: [{ kind: "leave.approved", link: "myleave" }] });
    const read = await as(tea)(request(app).post(`/api/notifications/${hers.body.items[0].id}/read`));
    expect(read.body.unread).toBe(0);
    expect((await as(reg)(request(app).post("/api/notifications/read-all"))).body.unread).toBe(0);
    // Someone else's notification is not found.
    expect((await as(reg)(request(app).post(`/api/notifications/${hers.body.items[0].id}/read`))).status).toBe(404);
  });
});
