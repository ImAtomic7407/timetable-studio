import { beforeEach, describe, expect, it } from "vitest";
import { resetDomain, authed, prisma } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { account, mon, publishSmallWeek, MONDAY } from "./weekFixture.js";
import { markByHand, scan } from "../src/services/attendance.js";
import { issueQr } from "../src/services/qr.js";
import { addLeave } from "../src/services/leave.js";
import { teacherIdFor } from "../src/services/teacherKeys.js";
import * as teachers from "../src/services/teachers.js";

const app = createApp();
beforeEach(resetDomain);

const TUESDAY = "2026-09-22";

describe("a teacher leaving and coming back", () => {
  it("keeps the teacher and their records, switches the account off and refuses marks from that day on", async () => {
    await publishSmallWeek();
    const rohan = await account("rohan", "teacher", "ROHAN");
    const card = await issueQr(rohan.id);
    await markByHand({ teacherKey: "mr-rohan", date: MONDAY, at: "08:40" }, undefined, mon(8, 40));

    const out = await teachers.markTeacherLeft(rohan.teacherId!, { leftOn: TUESDAY, reason: "Moved city" });
    expect(out).toMatchObject({ status: "LEFT", leftReason: "Moved city", accountSwitchedOff: true });
    expect(await prisma.user.findUniqueOrThrow({ where: { id: rohan.id } })).toMatchObject({ isActive: false });
    expect(await prisma.attendanceMark.count({ where: { teacherId: rohan.teacherId! } })).toBe(1);

    await expect(markByHand({ teacherKey: "mr-rohan", date: TUESDAY, at: "08:40" }, undefined, mon(8, 40))).rejects.toMatchObject({ code: "teacher_left" });
    await expect(scan(card.payload, undefined, mon(9, 0))).rejects.toBeTruthy();
    await expect(teachers.markTeacherLeft(rohan.teacherId!, { leftOn: TUESDAY })).rejects.toMatchObject({ status: 409 });

    const back = await teachers.markTeacherBack(rohan.teacherId!);
    expect(back).toMatchObject({ status: "CURRENT", leftOn: null, leftReason: null });
    expect(await prisma.user.findUniqueOrThrow({ where: { id: rohan.id } })).toMatchObject({ isActive: true });
  });

  it("refuses a date that is not a day", async () => {
    const t = await teachers.createTeacher({ employeeCode: "T1", name: "T" });
    await expect(teachers.markTeacherLeft(t!.id, { leftOn: "2026-13-40" })).rejects.toMatchObject({ status: 422 });
  });
});

describe("deleting a teacher", () => {
  it("deletes one added by mistake, set-up rows and all", async () => {
    const t = await teachers.createTeacher({ employeeCode: "OOPS", name: "Typo" });
    await teachers.addAvailabilityBlock(t!.id, { dayOfWeek: "MONDAY" });
    await teachers.deleteTeacher(t!.id);
    expect(await prisma.teacher.count({ where: { employeeCode: "OOPS" } })).toBe(0);
  });

  it("refuses one with history and says what to do instead", async () => {
    await publishSmallWeek();
    await markByHand({ teacherKey: "ms-meena", date: MONDAY, at: "08:40" }, undefined, mon(8, 40));
    const meena = await teacherIdFor("ms-meena");
    await expect(teachers.deleteTeacher(meena)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/attendance marks.*Mark them as left, or merge/) });
    expect(await prisma.teacher.count({ where: { id: meena } })).toBe(1);
  });

  it("refuses one a saved timetable still names", async () => {
    await publishSmallWeek();
    const sara = await teacherIdFor("ms-sara");
    await expect(teachers.deleteTeacher(sara)).rejects.toMatchObject({ message: expect.stringMatching(/timetables naming them/) });
  });
});

describe("merging a duplicate into the right teacher", () => {
  it("moves everything across; the target wins a clashing day; the duplicate stays as left and points at them", async () => {
    await publishSmallWeek();
    const reg = await account("reg", "registrar");
    // Meena was added twice: once from the timetable, once by hand with an account.
    const real = await teacherIdFor("ms-meena");
    const dupe = await account("meena2", "teacher", "MEENA-2");
    await prisma.teacherKey.create({ data: { key: "dr-meena", teacherId: dupe.teacherId! } });
    await prisma.teacherAvailability.create({ data: { teacherId: dupe.teacherId!, dayOfWeek: "FRIDAY" } });

    await markByHand({ teacherKey: "ms-meena", date: MONDAY, at: "08:40" }, undefined, mon(8, 40));
    await prisma.attendanceMark.create({ data: { date: MONDAY, teacherKey: "dr-meena", teacherId: dupe.teacherId!, teacherName: "Meena", status: "ON_TIME", method: "BY_HAND" } });
    await prisma.attendanceMark.create({ data: { date: TUESDAY, teacherKey: "dr-meena", teacherId: dupe.teacherId!, teacherName: "Meena", status: "LATE", method: "BY_HAND" } });
    await prisma.leaveRequest.create({
      data: { teacherKey: "dr-meena", teacherName: "Meena", teacherId: dupe.teacherId!, fromDate: "2026-09-25", toDate: "2026-09-25", part: "FULL", status: "PENDING" },
    });

    const r = await teachers.mergeTeacher(dupe.teacherId!, real, reg.id);
    expect(r).toMatchObject({
      into: { id: real },
      moved: { attendance: 1, leave: 1, timetableIds: 1, unavailableTimes: 1 },
      keptOnDuplicate: { attendanceDays: [MONDAY] },
      account: "moved",
    });
    expect(await prisma.teacherKey.findUniqueOrThrow({ where: { key: "dr-meena" } })).toMatchObject({ teacherId: real });
    expect(await prisma.teacherAccount.findUniqueOrThrow({ where: { userId: dupe.id } })).toMatchObject({ teacherId: real });
    expect(await prisma.teacher.findUniqueOrThrow({ where: { id: dupe.teacherId! } })).toMatchObject({ status: "LEFT", mergedIntoId: real });
    expect(await prisma.attendanceMark.count({ where: { teacherId: real } })).toBe(2);

    // Merged rows stay merged.
    await expect(teachers.markTeacherBack(dupe.teacherId!)).rejects.toMatchObject({ message: /merged into/ });
    await expect(teachers.mergeTeacher(dupe.teacherId!, real)).rejects.toMatchObject({ status: 409 });
    expect(await prisma.auditLog.count({ where: { action: "teacher.merge" } })).toBe(1);
  });

  it("switches the duplicate's account off when the target has one of its own", async () => {
    const a = await account("sara", "teacher", "SARA");
    const b = await account("sara2", "teacher", "SARA-2");
    const r = await teachers.mergeTeacher(b.teacherId!, a.teacherId!);
    expect(r.account).toBe("switched off");
    expect(await prisma.user.findUniqueOrThrow({ where: { id: b.id }, include: { teacherAccount: true } })).toMatchObject({ isActive: false, teacherAccount: { teacherId: b.teacherId } });
  });

  it("refuses merging into oneself or into someone who has left", async () => {
    const a = await teachers.createTeacher({ employeeCode: "A", name: "A" });
    const b = await teachers.createTeacher({ employeeCode: "B", name: "B" });
    await expect(teachers.mergeTeacher(a!.id, a!.id)).rejects.toMatchObject({ status: 422 });
    await teachers.markTeacherLeft(b!.id, { leftOn: MONDAY });
    await expect(teachers.mergeTeacher(a!.id, b!.id)).rejects.toMatchObject({ status: 409 });
  });

  it("the database refuses a merge pointer on a current teacher or onto itself", async () => {
    const a = await teachers.createTeacher({ employeeCode: "A", name: "A" });
    const b = await teachers.createTeacher({ employeeCode: "B", name: "B" });
    await expect(prisma.teacher.update({ where: { id: a!.id }, data: { mergedIntoId: b!.id } })).rejects.toThrow(/Teacher_left_check/);
    await expect(prisma.teacher.update({ where: { id: a!.id }, data: { status: "LEFT" } })).rejects.toThrow(/Teacher_left_check/);
    await expect(
      prisma.teacher.update({ where: { id: a!.id }, data: { status: "LEFT", leftOn: new Date(MONDAY), mergedIntoId: a!.id } }),
    ).rejects.toThrow(/Teacher_left_check/);
  });
});

describe("over HTTP", () => {
  it("leaves, comes back and merges through /api/teachers", async () => {
    const dev = await authed(app);
    const a = await teachers.createTeacher({ employeeCode: "A", name: "A" });
    const b = await teachers.createTeacher({ employeeCode: "B", name: "B" });
    const left = await dev.post(`/api/teachers/${a!.id}/left`).send({ leftOn: MONDAY, reason: "Retired" });
    expect(left.status, JSON.stringify(left.body)).toBe(200);
    expect((await dev.post(`/api/teachers/${a!.id}/left`).send({ leftOn: "monday" })).status).toBe(422);
    expect((await dev.post(`/api/teachers/${a!.id}/back`)).status).toBe(200);
    const merged = await dev.post(`/api/teachers/${a!.id}/merge`).send({ into: b!.id });
    expect(merged.status, JSON.stringify(merged.body)).toBe(200);
    expect(merged.body.into).toMatchObject({ id: b!.id, name: "B" });
    expect((await dev.delete(`/api/teachers/${b!.id}`)).status).toBe(409);
  });
});
