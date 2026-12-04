import { beforeEach, describe, expect, it } from "vitest";
import { resetDomain, authed, prisma, pw, teacherFields } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import * as users from "../src/services/users.js";
import { shape, HIDDEN } from "../src/log/logger.js";
import { importCsSchool } from "../scripts/import-cs-school.mts";

/**
 * The change history and its 30-day undo (docs/design-registrar-and-history.md §4):
 * what comes back, and every way an undo is refused.
 */
const app = createApp();
beforeEach(resetDomain);

const roleId = async (key: string) => (await prisma.role.findUniqueOrThrow({ where: { key } })).id;
async function signedIn(username: string, roleKey: string) {
  const u = await users.createUser({ username, name: username, password: pw(username), roleId: await roleId(roleKey), ...(await teacherFields(roleKey, username)) });
  return { id: u!.id, api: await authed(app, username, pw(username)) };
}
async function bcaClass() {
  const bca = await prisma.stream.create({ data: { code: "BCA", name: "BCA", durationYears: 3 } });
  return prisma.section.create({ data: { streamId: bca.id, yearNumber: 1, label: "A" } });
}
type Dev = Awaited<ReturnType<typeof authed>>;
const latest = async (api: Dev, area?: string) => (await api.get(`/api/history${area ? `?area=${area}` : ""}`).expect(200)).body[0];

describe("students", () => {
  it("takes back a list of 30 students whole, then brings them back with every detail", async () => {
    const dev = await authed(app);
    const sec = await bcaClass();
    const tag = (i: number) => String.fromCharCode(65 + Math.floor(i / 26), 97 + (i % 26));
    const list = Array.from({ length: 30 }, (_, i) => ({ name: `Student ${tag(i)}`, sectionId: sec.id, phone: `98765${String(43210 + i)}`, fatherName: `Father ${tag(i)}` }));
    await dev.post("/api/students/import").send({ students: list }).expect(200);
    const before = await prisma.student.findMany({ orderBy: { rollNo: "asc" }, select: { id: true, rollNo: true, name: true, phone: true, fatherName: true, sectionId: true } });
    expect(before).toHaveLength(30);

    const added = await latest(dev, "students");
    expect(added).toMatchObject({ action: "student.import", count: 30, canUndo: true });
    expect(added.summary).toContain("Added 30 students");
    const undone = await dev.post(`/api/history/${added.id}/undo`).expect(200);
    expect(await prisma.student.count()).toBe(0);
    expect(await prisma.studentPlacement.count()).toBe(0);
    expect((await latest(dev, "students")).summary).toBe(`Undid: ${added.summary}`);

    // The undo is a change too: undoing it brings all 30 back as they were.
    await dev.post(`/api/history/${undone.body.id}/undo`).expect(200);
    const back = await prisma.student.findMany({ orderBy: { rollNo: "asc" }, select: { id: true, rollNo: true, name: true, phone: true, fatherName: true, sectionId: true } });
    expect(back).toEqual(before);
    expect(await prisma.studentPlacement.count()).toBe(30);

    // A change already undone can't be undone twice.
    const again = await dev.post(`/api/history/${added.id}/undo`).expect(409);
    expect(again.body.error.message).toContain("already undone");
  });

  it("refuses to take away a student who has attendance marks", async () => {
    const dev = await authed(app);
    const sec = await bcaClass();
    const made = (await dev.post("/api/students").send({ name: "Asha Kumari", sectionId: sec.id }).expect(201)).body;
    const sheet = await prisma.classAttendance.create({
      data: { date: "2026-10-14", period: 1, sectionId: sec.id, classId: "BCA-1-A", className: "BCA 1 A", subjectName: "C", teacherKey: "t", teacherName: "T", startsAt: "09:00", endsAt: "09:50" },
    });
    await prisma.studentAttendance.create({ data: { sheetId: sheet.id, studentId: made.id, present: true } });

    const res = await dev.post(`/api/history/${(await latest(dev, "students")).id}/undo`).expect(409);
    expect(res.body.error.message).toContain("has attendance marks");
    expect(res.body.error.message).toContain("Mark them as left instead");
    expect(await prisma.student.count()).toBe(1);
  });

  it("puts an edit back, and names a later change that has to be undone first", async () => {
    const dev = await authed(app);
    const sec = await bcaClass();
    const made = (await dev.post("/api/students").send({ name: "Asha Kumari", sectionId: sec.id, phone: "9876543210" }).expect(201)).body;
    await dev.patch(`/api/students/${made.id}`).send({ name: "Asha K", phone: "9876500000" }).expect(200);
    const rename = await latest(dev, "students");
    await dev.patch(`/api/students/${made.id}`).send({ name: "Asha Kumari Singh" }).expect(200);

    const blocked = await dev.post(`/api/history/${rename.id}/undo`).expect(409);
    expect(blocked.body.error.message).toMatch(/changed again by .+ Undo that first/);

    await dev.post(`/api/history/${(await latest(dev, "students")).id}/undo`).expect(200);
    await dev.post(`/api/history/${rename.id}/undo`).expect(200);
    expect(await prisma.student.findUniqueOrThrow({ where: { id: made.id } })).toMatchObject({ name: "Asha Kumari", phone: "9876543210" });
  });

  it("lets go of a change after 30 days", async () => {
    const dev = await authed(app);
    const sec = await bcaClass();
    await dev.post("/api/students").send({ name: "Asha Kumari", sectionId: sec.id }).expect(201);
    const set = await latest(dev, "students");
    await prisma.changeSet.update({ where: { id: set.id }, data: { at: new Date(Date.now() - 31 * 86_400_000) } });
    expect((await latest(dev, "students")).canUndo).toBe(false);
    const res = await dev.post(`/api/history/${set.id}/undo`).expect(409);
    expect(res.body.error.message).toContain("30 days");
  });

  it("never sends the kept copies, and the log hides them", async () => {
    const dev = await authed(app);
    const sec = await bcaClass();
    await dev.post("/api/students").send({ name: "Asha Kumari", sectionId: sec.id, phone: "9876543210" }).expect(201);
    const res = await dev.get("/api/history").expect(200);
    expect(JSON.stringify(res.body)).not.toContain("9876543210");
    expect(res.body[0]).not.toHaveProperty("items");
    const kept = await prisma.changeItem.findFirstOrThrow({ where: { table: "Student" } });
    expect(JSON.stringify(kept.after)).toContain("9876543210");
    expect(shape({ before: kept.after, after: kept.after })).toEqual({ before: HIDDEN, after: HIDDEN });
  });

  it("needs the area's own rights to undo, not just the audit log", async () => {
    const dev = await authed(app);
    const sec = await bcaClass();
    await dev.post("/api/students").send({ name: "Asha Kumari", sectionId: sec.id }).expect(201);
    const set = await latest(dev, "students");

    const auditor = await prisma.role.create({ data: { key: "auditor", name: "Auditor", permissions: { create: [{ permissionKey: "audit.read" }] } } });
    const a = await users.createUser({ username: "auditor1", name: "Auditor", password: pw("auditor1"), roleId: auditor.id });
    const api = await authed(app, "auditor1", pw("auditor1"));
    expect((await api.get("/api/history")).status).toBe(200);
    expect((await api.post(`/api/history/${set.id}/undo`)).status).toBe(403);
    expect(a).toBeTruthy();

    const teacher = await signedIn("teach1", "teacher");
    expect((await teacher.api.get("/api/history")).status).toBe(403);
    expect((await teacher.api.post(`/api/history/${set.id}/undo`)).status).toBe(403);

    // The registrar holds the student rights, so it may.
    const reg = await signedIn("rekha", "registrar");
    await reg.api.post(`/api/history/${set.id}/undo`).expect(200);
    expect(await prisma.student.count()).toBe(0);
  });
});

describe("accounts and roles", () => {
  it("refuses an undo on your own account or on one not below you", async () => {
    const dev = await authed(app);
    const reg = await signedIn("rekha", "registrar");
    const other = await signedIn("rekha2", "registrar");

    await dev.patch(`/api/users/${reg.id}`).send({ name: "Rekha Devi" }).expect(200);
    const own = await reg.api.post(`/api/history/${(await latest(dev, "accounts")).id}/undo`).expect(403);
    expect(own.body.error.message).toContain("your own account");

    await dev.patch(`/api/users/${other.id}`).send({ name: "Another Registrar" }).expect(200);
    const equal = await reg.api.post(`/api/history/${(await latest(dev, "accounts")).id}/undo`).expect(403);
    expect(equal.body.error.message).toContain("not below yours");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: other.id } })).name).toBe("Another Registrar");
  });

  it("takes back a teacher account the registrar made, and a returned sign-in needs a new password", async () => {
    const reg = await signedIn("rekha", "registrar");
    const t = await teacherFields("teacher", "newteach");
    const made = (await reg.api.post("/api/users").send({ username: "newteach", name: "New Teacher", roleId: await roleId("teacher"), password: pw("newteach"), ...t }).expect(201)).body;
    const set = await latest(reg.api, "accounts");
    const undone = await reg.api.post(`/api/history/${set.id}/undo`).expect(200);
    expect(await prisma.user.findUnique({ where: { id: made.id } })).toBeNull();

    await reg.api.post(`/api/history/${undone.body.id}/undo`).expect(200);
    const back = await prisma.user.findUniqueOrThrow({ where: { id: made.id }, include: { teacherAccount: true } });
    expect(back.mustChangePassword).toBe(true);
    expect(back.teacherAccount?.teacherId).toBe(t.teacherId);
  });

  it("refuses an undo that would make a role as strong as the actor's", async () => {
    const dev = await authed(app);
    const reg = await signedIn("rekha", "registrar");
    const regKeys = (await prisma.rolePermission.findMany({ where: { roleId: await roleId("registrar") } })).map((p) => p.permissionKey);
    const twin = (await dev.post("/api/roles").send({ key: "twin", name: "Twin", permissions: regKeys }).expect(201)).body;
    await dev.put(`/api/roles/${twin.id}/permissions`).send({ permissions: regKeys.filter((k) => k !== "users.manage") }).expect(200);

    const res = await reg.api.post(`/api/history/${(await latest(dev, "roles")).id}/undo`).expect(403);
    expect(res.body.error.message).toContain("as strong as yours");
    expect(await prisma.rolePermission.count({ where: { roleId: twin.id, permissionKey: "users.manage" } })).toBe(0);
  });
});

describe("timetables", () => {
  const cell = (subjectId: string, teacherId: string, roomId: string) => ({ subjectId, teacherId, roomId, locked: false, note: "" });

  async function csDraft(dev: Dev) {
    await importCsSchool();
    const list = await dev.get("/api/timetables");
    return (await dev.get(`/api/timetables/${list.body[0].id}`)).body as { id: string; name: string; version: number; cells: Record<string, unknown> };
  }

  it("keeps only the slots a save changed, and puts them back", async () => {
    const dev = await authed(app);
    const draft = await csDraft(dev);
    const key = "BCA-1-A|Monday|1";
    const was = draft.cells[key] ?? null;
    await dev.patch(`/api/timetables/${draft.id}/cells`).send({ version: draft.version, changes: { [key]: cell("PSTC", "dr-mohan", "R-401") } }).expect(200);

    const set = await latest(dev, "timetables");
    expect(set.summary).toBe(`Changed 1 slot in ${draft.name}`);
    const items = await prisma.changeItem.findMany({ where: { setId: set.id } });
    expect(items).toHaveLength(1);
    expect(Object.keys((items[0].after as { parts: { cells: object } }).parts.cells)).toEqual([key]);

    await dev.post(`/api/history/${set.id}/undo`).expect(200);
    const now = await prisma.timetable.findUniqueOrThrow({ where: { id: draft.id } });
    expect((now.cells as Record<string, unknown>)[key] ?? null).toEqual(was);
    expect(now.version).toBe(draft.version + 2);
  });

  it("refuses an undo on a draft the actor is not listed on", async () => {
    const dev = await authed(app);
    const draft = await csDraft(dev);
    await dev.patch(`/api/timetables/${draft.id}`).send({ name: "Renamed by the developer" }).expect(200);
    const reg = await signedIn("rekha", "registrar");
    const res = await reg.api.post(`/api/history/${(await latest(dev, "timetables")).id}/undo`).expect(403);
    expect(res.body.error.message).toContain("Only the people the developer listed");
  });

  it("brings back a deleted draft with its list, and reopens a finalized one", async () => {
    const reg = await signedIn("rekha", "registrar");
    const made = (await reg.api.post("/api/timetables").send({ name: "Try" }).expect(201)).body;
    await reg.api.post(`/api/timetables/${made.id}/finalize`).expect(200);
    await reg.api.post(`/api/history/${(await latest(reg.api, "timetables")).id}/undo`).expect(200);
    expect((await prisma.timetable.findUniqueOrThrow({ where: { id: made.id } })).stage).toBe("DRAFT");

    await reg.api.delete(`/api/timetables/${made.id}`).expect(204);
    await reg.api.post(`/api/history/${(await latest(reg.api, "timetables")).id}/undo`).expect(200);
    const back = await reg.api.get(`/api/timetables/${made.id}`).expect(200);
    expect(back.body.access).toMatchObject({ canEdit: true, editors: [{ id: reg.id }] });
  });

  it("refuses to take away a timetable that has been published since it was made", async () => {
    const dev = await authed(app);
    const made = (await dev.post("/api/timetables").send({ name: "Live" }).expect(201)).body;
    const create = await latest(dev, "timetables");
    const rules = (made.config.rules as { id: string; weight: number }[]).map((r) => (r.id === "required-classes" ? { ...r, weight: 0 } : r));
    await dev.patch(`/api/timetables/${made.id}/config`).send({ version: made.version, config: { rules } }).expect(200);
    await dev.post(`/api/timetables/${made.id}/finalize`).expect(200);
    await dev.post(`/api/timetables/${made.id}/publish`).expect(200);
    const res = await dev.post(`/api/history/${create.id}/undo`).expect(409);
    expect(res.body.error.message).toContain("published");
    expect(await prisma.timetable.count({ where: { id: made.id } })).toBe(1);
  });
});
