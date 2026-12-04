import { beforeEach, describe, expect, it } from "vitest";
import { resetDomain, prisma } from "./helpers.js";
import { account, mon, publishSmallWeek, MONDAY } from "./weekFixture.js";
import { markByHand } from "../src/services/attendance.js";
import { assign } from "../src/services/cover.js";
import { addLeave } from "../src/services/leave.js";
import { forgetPublishedTimetable, fromTimetable, publishedTimetable } from "../src/services/publishedTimetable.js";
import { DEFAULT_RULES, evaluate } from "@core";
import { getRuleBookEntry, setRuleBookEntry } from "../src/services/rules.js";

/**
 * The guards from migration 20261009120000_reliability_guards. Prisma's schema cannot
 * describe them, so a fresh `prisma db push` would drop them silently; these tests notice.
 */
beforeEach(resetDomain);

const SAT = new Date(2026, 8, 19, 10, 0);

describe("database guards exist", () => {
  it("has every partial unique index and unread index", async () => {
    const rows = await prisma.$queryRaw<{ indexname: string }[]>`SELECT indexname FROM pg_indexes WHERE schemaname = current_schema()`;
    const names = rows.map((r) => r.indexname);
    for (const n of [
      "CoverAssignment_live_class_key", "CoverAssignment_live_teacher_key", "QrCredential_live_user_key",
      "ConstraintConfig_global_key", "ConstraintConfig_scoped_key", "TeacherAvailability_whole_day_key",
      "Notification_unread_idx", "Message_teacher_unread_idx", "Message_office_unread_idx",
      "StudentPlacement_open_key", "FaceLoginDevice_live_key",
    ]) expect(names).toContain(n);
  });

  it("has every CHECK", async () => {
    const rows = await prisma.$queryRaw<{ conname: string }[]>`SELECT conname FROM pg_constraint WHERE contype = 'c'`;
    const names = rows.map((r) => r.conname);
    for (const n of [
      "Stream_durationYears_check", "Section_yearNumber_check", "Section_freePeriodsPerWeek_check", "Room_capacity_check",
      "Teacher_limits_check", "TeacherAvailability_period_check", "PeriodSlot_times_check", "AttendanceDay_date_check",
      "AttendanceMark_date_check", "LeaveRequest_dates_check", "CoverAssignment_date_check",
      "StudentPlacement_days_check", "FaceSettings_ranges_check",
    ]) expect(names).toContain(n);
  });

  it("has the class-matches triggers", async () => {
    const rows = await prisma.$queryRaw<{ tgname: string }[]>`SELECT tgname FROM pg_trigger WHERE NOT tgisinternal`;
    const names = rows.map((r) => r.tgname);
    for (const n of ["Student_class_matches", "StudentPlacement_class_matches"]) expect(names).toContain(n);
  });

  it("has the placement EXCLUDE and the keys Prisma cannot name in a relation", async () => {
    const rows = await prisma.$queryRaw<{ conname: string }[]>`SELECT conname FROM pg_constraint WHERE contype IN ('x', 'f')`;
    const names = rows.map((r) => r.conname);
    for (const n of ["StudentPlacement_no_overlap", "Membership_optionId_fieldId_fkey", "FaceSighting_deviceId_fkey"]) expect(names).toContain(n);
  });
});

describe("one live row", () => {
  const idOf = async (key: string) => (await prisma.teacherKey.findUniqueOrThrow({ where: { key } })).teacherId;
  const cover = async (coverKey: string, sectionId = "bca1a") => ({
    date: MONDAY, period: 1, sectionId, absentKey: "ms-sara", absentName: "Ms. Sara", coverKey, coverName: coverKey,
    absentTeacherId: await idOf("ms-sara"), coverTeacherId: await idOf(coverKey),
  });

  it("two people covering the same class at the same moment: one wins", async () => {
    await publishSmallWeek();
    for (const key of ["mr-rohan", "ms-meena"]) await markByHand({ teacherKey: key, date: MONDAY, at: "08:40" }, undefined, mon(8, 40));
    const results = await Promise.allSettled(
      ["mr-rohan", "ms-meena"].map((teacherKey) => assign({ date: MONDAY, period: 1, sectionId: "bca1a", teacherKey }, undefined, mon(8, 45))),
    );
    // Either both ran one after the other (the second replaced the first) or one was refused.
    expect(results.some((r) => r.status === "fulfilled")).toBe(true);
    expect(await prisma.coverAssignment.count({ where: { date: MONDAY, period: 1, sectionId: "bca1a", releasedAt: null } })).toBe(1);
  });

  it("refuses a second live cover for a class or for a teacher, but keeps released ones", async () => {
    await publishSmallWeek();
    await prisma.coverAssignment.create({ data: await cover("mr-rohan") });
    await expect(prisma.coverAssignment.create({ data: await cover("ms-meena") })).rejects.toMatchObject({ code: "P2002" });
    await expect(prisma.coverAssignment.create({ data: await cover("mr-rohan", "bca1b") })).rejects.toMatchObject({ code: "P2002" });
    await prisma.coverAssignment.updateMany({ data: { releasedAt: new Date() } });
    await prisma.coverAssignment.create({ data: await cover("ms-meena") });
  });

  it("one working QR card per person", async () => {
    const u = await account("asha", "teacher");
    await prisma.qrCredential.create({ data: { userId: u.id, secretHash: "a" } });
    await expect(prisma.qrCredential.create({ data: { userId: u.id, secretHash: "b" } })).rejects.toMatchObject({ code: "P2002" });
    await prisma.qrCredential.updateMany({ data: { revokedAt: new Date() } });
    await prisma.qrCredential.create({ data: { userId: u.id, secretHash: "c" } });
  });

  it("one college-wide setting per rule", async () => {
    const rule = await prisma.constraintRule.create({ data: { key: "guard-test", description: "x", isHardByDefault: false } });
    const row = { ruleId: rule.id, scope: "GLOBAL" as const, isHard: false, weight: 5, params: {} };
    try {
      await prisma.constraintConfig.create({ data: row });
      await expect(prisma.constraintConfig.create({ data: row })).rejects.toMatchObject({ code: "P2002" });
    } finally {
      // The rule catalog is not cleared between tests.
      await prisma.constraintConfig.deleteMany({ where: { ruleId: rule.id } });
      await prisma.constraintRule.delete({ where: { id: rule.id } });
    }
  });

  it("one whole-day block per teacher and weekday", async () => {
    const t = await prisma.teacher.create({ data: { employeeCode: "T1", name: "T" } });
    await prisma.teacherAvailability.create({ data: { teacherId: t.id, dayOfWeek: "MONDAY" } });
    await expect(prisma.teacherAvailability.create({ data: { teacherId: t.id, dayOfWeek: "MONDAY" } })).rejects.toMatchObject({ code: "P2002" });
  });

  it("two leave entries for the same teacher and day at the same moment: one is refused", async () => {
    await publishSmallWeek();
    const reg = await account("reg", "registrar");
    const results = await Promise.allSettled([1, 2].map(() => addLeave({ teacherKey: "ms-sara", fromDate: MONDAY }, reg.id, SAT)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await prisma.leaveRequest.count({ where: { teacherKey: "ms-sara" } })).toBe(1);
  });
});

describe("values that can never be right", () => {
  it("refuses bad dates, numbers and times", async () => {
    const t = await prisma.teacher.create({ data: { employeeCode: "T1", name: "T" } });
    await expect(prisma.coverAssignment.create({
      data: { date: "2026-9-21", period: 1, sectionId: "s", absentKey: "a", absentName: "a", coverKey: "b", coverName: "b", absentTeacherId: t.id, coverTeacherId: t.id },
    })).rejects.toThrow(/CoverAssignment_date_check/);
    await expect(prisma.stream.create({ data: { code: "X", name: "X", durationYears: 0 } })).rejects.toThrow(/Stream_durationYears_check/);
    await expect(prisma.leaveRequest.create({
      data: { teacherKey: "k", teacherName: "k", teacherId: t.id, fromDate: "2026-09-22", toDate: "2026-09-21", part: "FULL", status: "PENDING" },
    } as never)).rejects.toThrow(/LeaveRequest_dates_check/);
  });
});

describe("special rules", () => {
  it("both clash rules start at full weight and special; a clash is marked special", () => {
    for (const id of ["teacher-clash", "room-clash"]) expect(DEFAULT_RULES.find((r) => r.id === id)).toMatchObject({ weight: 100, special: true });
    const cell = (subjectId: string) => ({ subjectId, teacherId: "t1", roomId: "r1", locked: false, note: "" });
    const base = {
      cells: { "a|Monday|1": cell("c"), "b|Monday|1": cell("m") },
      sections: [{ id: "a", name: "A", program: "bca", year: 1, section: "A" }, { id: "b", name: "B", program: "bca", year: 1, section: "B" }],
      subjects: { c: { id: "c", name: "C", code: "C", kind: "theory", programs: ["bca"], weeklyCount: 1, eligibleTeacherIds: [] } },
      teachers: {}, batchSubjects: [], sharedRoomIds: new Set<string>(), labRoomIds: new Set<string>(),
    } as never as Parameters<typeof evaluate>[0];
    const clashes = (rules: typeof DEFAULT_RULES) =>
      evaluate({ ...base, rules: Object.fromEntries(rules.map((r) => [r.id, r])) }).filter((v) => v.ruleId === "teacher-clash");
    expect(clashes(DEFAULT_RULES)[0]).toMatchObject({ special: true, severity: "hard" });
    // A copy saved before the mark existed takes the default; switching it off is kept.
    const noMark = DEFAULT_RULES.map(({ special: _, ...r }) => r);
    expect(clashes(noMark)[0].special).toBe(true);
    expect(clashes(DEFAULT_RULES.map((r) => ({ ...r, special: false })))[0].special).toBeUndefined();
  });

  it("the rule book keeps the mark, and a save without it leaves it alone", async () => {
    expect((await getRuleBookEntry("teacher_clash")).special).toBeNull();
    await setRuleBookEntry("teacher_clash", { weight: 100, special: false });
    await setRuleBookEntry("teacher_clash", { weight: 90 });
    expect(await getRuleBookEntry("teacher_clash")).toMatchObject({ weight: 90, special: false });
    await prisma.constraintConfig.deleteMany({});
  });
});

describe("published timetable cache", () => {
  it("hands out one frozen copy until the timetable changes", async () => {
    forgetPublishedTimetable();
    const row = await publishSmallWeek();
    const a = await publishedTimetable();
    expect(await publishedTimetable()).toBe(a);
    expect(Object.isFrozen(a)).toBe(true);
    const made = fromTimetable(a!, "test", () => ({ n: 1 }));
    expect(fromTimetable(a!, "test", () => ({ n: 2 }))).toBe(made);

    await prisma.timetable.update({ where: { id: row.id }, data: { name: "Renamed" } });
    const b = await publishedTimetable();
    expect(b).not.toBe(a);
    expect(b!.name).toBe("Renamed");

    await prisma.timetable.update({ where: { id: row.id }, data: { stage: "DRAFT" } });
    expect(await publishedTimetable()).toBeNull();
  });
});

describe("second round: students, clubs and faces", () => {
  async function student() {
    const stream = await prisma.stream.upsert({ where: { code: "BCA" }, update: {}, create: { code: "BCA", name: "BCA", durationYears: 3 } });
    const section = (label: string) => prisma.section.upsert({
      where: { streamId_yearNumber_label: { streamId: stream.id, yearNumber: 1, label } },
      update: {}, create: { streamId: stream.id, yearNumber: 1, label },
    });
    const [a, b] = [await section("A"), await section("B")];
    const s = await prisma.student.create({ data: { rollNo: "26BCA1", admissionYear: 2026, serial: 1, name: "Asha", sectionId: a.id } });
    return { s, a, b };
  }
  const day = (d: string) => new Date(`${d}T00:00:00Z`);

  it("a membership's club must be one of its own field's options", async () => {
    const { s } = await student();
    const mk = (label: string) => prisma.studentField.create({
      data: { label, kind: "MEMBERSHIP", rules: {}, order: 90, options: { create: [{ label: `${label} 1`, order: 1 }] } },
      include: { options: true },
    });
    const [clubs, teams] = [await mk("Clubs"), await mk("Teams")];
    await expect(prisma.membership.create({
      data: { studentId: s.id, fieldId: clubs.id, optionId: teams.options[0].id, state: "REQUESTED" },
    })).rejects.toMatchObject({ code: "P2003" });
    await prisma.membership.create({ data: { studentId: s.id, fieldId: clubs.id, optionId: clubs.options[0].id, state: "REQUESTED" } });
  });

  it("class history: one open class, no overlapping days, no end before start", async () => {
    const { s, a, b } = await student();
    await prisma.studentPlacement.create({ data: { studentId: s.id, sectionId: a.id, fromDay: day("2026-07-01") } });
    // A second open class.
    await expect(prisma.studentPlacement.create({ data: { studentId: s.id, sectionId: b.id, fromDay: day("2026-08-01") } }))
      .rejects.toMatchObject({ code: "P2002" });
    // Closed, but reaching into the open one.
    await expect(prisma.studentPlacement.create({ data: { studentId: s.id, sectionId: b.id, fromDay: day("2026-06-01"), toDay: day("2026-07-02") } }))
      .rejects.toThrow(/StudentPlacement_no_overlap/);
    await expect(prisma.studentPlacement.create({ data: { studentId: s.id, sectionId: b.id, fromDay: day("2026-06-10"), toDay: day("2026-06-01") } }))
      .rejects.toThrow(/StudentPlacement_days_check/);
    // A move: the old class ends the day the new one starts, and the student's class
    // changes in the same transaction. Half a move is refused at commit.
    await expect(prisma.$transaction([
      prisma.studentPlacement.updateMany({ where: { studentId: s.id, toDay: null }, data: { toDay: day("2026-09-01") } }),
      prisma.studentPlacement.create({ data: { studentId: s.id, sectionId: b.id, fromDay: day("2026-09-01") } }),
    ])).rejects.toThrow(/StudentPlacement_matches_student/);
    await expect(prisma.student.update({ where: { id: s.id }, data: { sectionId: b.id } })).rejects.toThrow(/StudentPlacement_matches_student/);
    await prisma.$transaction([
      prisma.studentPlacement.updateMany({ where: { studentId: s.id, toDay: null }, data: { toDay: day("2026-09-01") } }),
      prisma.studentPlacement.create({ data: { studentId: s.id, sectionId: b.id, fromDay: day("2026-09-01") } }),
      prisma.student.update({ where: { id: s.id }, data: { sectionId: b.id } }),
    ]);
    // Another student's history is their own.
    const other = await prisma.student.create({ data: { rollNo: "26BCA2", admissionYear: 2026, serial: 2, name: "Ravi", sectionId: a.id } });
    await prisma.studentPlacement.create({ data: { studentId: other.id, sectionId: a.id, fromDay: day("2026-07-01") } });
  });

  it("a sighting must name a known kiosk", async () => {
    const row = { id: "s-1", subjectId: "t-1", at: new Date(), score: 0.6, margin: 0.1, result: "pending" };
    await expect(prisma.faceSighting.create({ data: { ...row, deviceId: "nobody" } })).rejects.toMatchObject({ code: "P2003" });
    const kiosk = await prisma.faceDevice.create({ data: { name: "Gate", tokenHash: "h" } });
    await prisma.faceSighting.create({ data: { ...row, deviceId: kiosk.id } });
  });

  it("one live sign-in key per person, but one shared key may serve several people", async () => {
    const [u1, u2] = [await account("meena", "dev"), await account("rohan", "dev")];
    const key = { publicKey: "shared-front-office", label: "Front office" };
    const first = await prisma.faceLoginDevice.create({ data: { userId: u1.id, ...key } });
    await expect(prisma.faceLoginDevice.create({ data: { userId: u1.id, ...key } })).rejects.toMatchObject({ code: "P2002" });
    await prisma.faceLoginDevice.create({ data: { userId: u2.id, ...key } });
    await prisma.faceLoginDevice.update({ where: { id: first.id }, data: { revokedAt: new Date() } });
    await prisma.faceLoginDevice.create({ data: { userId: u1.id, ...key } });
  });

  it("face settings outside their ranges are refused by the database too", async () => {
    await prisma.faceSettings.upsert({ where: { id: "default" }, update: {}, create: {} });
    for (const bad of [{ similarity: 1.5 }, { loginSimilarity: 0.1 }, { margin: -0.1 }, { framesNeeded: 9, framesWindow: 5 }, { libraryDays: 0 }, { deskMarking: "eyes" }]) {
      await expect(prisma.faceSettings.update({ where: { id: "default" }, data: bad })).rejects.toThrow(/FaceSettings_ranges_check/);
    }
    await prisma.faceSettings.update({ where: { id: "default" }, data: { similarity: 0.5, framesNeeded: 5, framesWindow: 5 } });
    await prisma.faceSettings.deleteMany();
  });
});
