import { beforeEach, describe, expect, it, vi, afterEach } from "vitest";
import { resetDomain, prisma } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { college, studentClient, allKeys, type Client } from "./studentFixture.js";
import { resetAnswerLimits, create as createRequest, ensureBirthDateRequest } from "../src/services/fieldRequests.js";
import { birthDateOf } from "../src/services/birthCheck.js";
import { account } from "./weekFixture.js";
import { authed } from "./helpers.js";
import { hashPassword } from "../src/auth/password.js";
import { recent, resetLogForTests } from "../src/log/logger.js";

const app = createApp();
beforeEach(async () => {
  resetAnswerLimits();
  resetLogForTests();
  await resetDomain();
});
afterEach(() => vi.useRealTimers());

const field = async (dev: Client, o: Record<string, unknown>) => (await dev.post("/api/student-fields").send({ kind: "TEXT", ...o }).expect(201)).body;
const ask = (office: Client, o: Record<string, unknown>) => office.post("/api/notice-board/requests").send({ note: "Needed for the scholarship list", everyone: true, ...o });

async function setup() {
  const c = await college(app);
  const hobby = await field(c.dev, { label: "Hobby", kind: "TEXT" });
  const asha = await studentClient(app, c.asha.id);
  return { c, hobby, asha };
}

describe("information requests: office side", () => {
  it("asks everyone, counts answers, pages the missing list, and closes", async () => {
    const { c, hobby, asha } = await setup();
    const made = (await ask(c.office, { fieldId: hobby.id }).expect(201)).body;
    expect(made).toMatchObject({ asked: 3, answered: 0, open: true });
    await asha.post(`/api/student/requests/${made.id}`).send({ value: "Chess" }).expect(200);
    const list = (await c.office.get("/api/notice-board/requests").expect(200)).body;
    expect(list.requests[0]).toMatchObject({ id: made.id, asked: 3, answered: 1 });
    const prog = (await c.office.get(`/api/notice-board/requests/${made.id}/progress`).expect(200)).body;
    expect(prog).toMatchObject({ asked: 3, answered: 1 });
    const missing = (await c.office.get(`/api/notice-board/requests/${made.id}/missing`).expect(200)).body;
    expect(missing.rows.map((r: { rollNo: string }) => r.rollNo)).toEqual(["26BCA002", "26BCA003"]);
    expect(missing.next).toBeNull();
    expect(allKeys(missing).has("phone")).toBe(false);
    const closed = (await c.office.post(`/api/notice-board/requests/${made.id}/close`).expect(200)).body;
    expect(closed.open).toBe(false);
    await asha.post(`/api/student/requests/${made.id}`).send({ value: "Go" }).expect(409);
  });

  it("pages 50 at a time, class then roll no.", async () => {
    const { c, hobby } = await setup();
    for (let i = 10; i < 70; i++) {
      const s = await prisma.student.create({ data: { rollNo: `26BCA${String(i).padStart(3, "0")}`, admissionYear: 2026, serial: i, name: `S${i}`, sectionId: c.a.id } });
      await prisma.studentPlacement.create({ data: { studentId: s.id, sectionId: c.a.id, fromDay: new Date("2026-09-01T00:00:00Z") } });
    }
    const made = (await ask(c.office, { fieldId: hobby.id }).expect(201)).body;
    const p1 = (await c.office.get(`/api/notice-board/requests/${made.id}/missing`).expect(200)).body;
    expect(p1.rows).toHaveLength(50);
    expect(p1.next).toBeTruthy();
    const p2 = (await c.office.get(`/api/notice-board/requests/${made.id}/missing?after=${encodeURIComponent(p1.next)}`).expect(200)).body;
    expect(p2.rows.length).toBe(13);
    expect(new Set([...p1.rows, ...p2.rows].map((r: { rollNo: string }) => r.rollNo)).size).toBe(63);
  });

  it("makes a new field in the same step only with the students settings permission", async () => {
    const { c } = await setup();
    // The registrar has notices.manage but not students.settings.
    await ask(c.office, { newField: { label: "Blood donor", kind: "YES_NO" } }).expect(403);
    expect(await prisma.studentField.count({ where: { label: "Blood donor" } })).toBe(0);
    const made = (await ask(c.dev, { newField: { label: "Blood donor", kind: "YES_NO" } }).expect(201)).body;
    expect(made.field.label).toBe("Blood donor");
    expect(await prisma.studentField.count({ where: { label: "Blood donor" } })).toBe(1);
  });

  it("refuses a private field without students.contacts (service check), a membership field, and an archived field", async () => {
    const { c } = await setup();
    const secret = await field(c.dev, { label: "Aadhaar", kind: "TEXT", private: true });
    const club = (await c.dev.post("/api/student-fields").send({ label: "Club", kind: "MEMBERSHIP", options: [{ label: "Chess" }] }).expect(201)).body;
    const old = await field(c.dev, { label: "Old thing" });
    await c.dev.post(`/api/student-fields/${old.id}/archive`).send({ version: 1 }).catch(() => undefined);
    await prisma.studentField.update({ where: { id: old.id }, data: { archivedAt: new Date() } });
    const clerk = new Set(["notices.manage"]);
    await expect(createRequest(c.users.sara.id, { fieldId: secret.id, note: "x", everyone: true }, clerk)).rejects.toMatchObject({ status: 403 });
    await expect(createRequest(c.users.sara.id, { fieldId: secret.id, note: "x", everyone: true }, new Set(["notices.manage", "students.contacts"]))).resolves.toBeTruthy();
    await ask(c.dev, { fieldId: club.id }).expect(422);
    await ask(c.dev, { newField: { label: "Another club", kind: "MEMBERSHIP", options: [{ label: "A" }] } }).expect(422);
    await ask(c.dev, { fieldId: old.id }).expect(422);
    expect(await prisma.fieldRequest.count()).toBe(1);
    // A reader without contacts sees no answer counts for a private field.
    const list = await import("../src/services/fieldRequests.js").then((m) => m.officeList(clerk));
    expect(list.requests[0].answered).toBeNull();
    await expect(import("../src/services/fieldRequests.js").then((m) => m.progress(list.requests[0].id, clerk))).rejects.toMatchObject({ status: 403 });
    await expect(import("../src/services/fieldRequests.js").then((m) => m.missing(list.requests[0].id, clerk))).rejects.toMatchObject({ status: 403 });
  });

  it("refuses bad input and needs notices.manage; a teacher cannot ask", async () => {
    const { c, hobby } = await setup();
    await ask(c.office, { fieldId: hobby.id, note: "  " }).expect(422);
    await ask(c.office, { fieldId: hobby.id, until: "2020-01-01" }).expect(422);
    await ask(c.office, { fieldId: hobby.id, everyone: false }).expect(422);
    await ask(c.office, {}).expect(422);
    await ask(c.office, { fieldId: hobby.id, newField: { label: "X", kind: "TEXT" } }).expect(422);
    await ask(c.office, { fieldId: "nope" }).expect(404);
    await ask(c.office, { fieldId: hobby.id, studentId: "x" }).expect(422);
    await ask(c.sara, { fieldId: hobby.id }).expect(403);
    await c.sara.get("/api/notice-board/requests").expect(403);
  });
});

describe("information requests: student side", () => {
  it("shows the open request with the field, takes the answer through the field rules, and audits without the value", async () => {
    const { c, asha } = await setup();
    const age = await field(c.dev, { label: "Shoe size", kind: "NUMBER", rules: { places: 0, lowest: 1, highest: 20 } });
    const made = (await ask(c.office, { fieldId: age.id }).expect(201)).body;
    const open = (await asha.get("/api/student/requests").expect(200)).body.requests;
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ id: made.id, note: "Needed for the scholarship list", answered: false, value: null, field: { label: "Shoe size", kind: "NUMBER" } });
    expect(allKeys(open).has("fieldId")).toBe(false);
    expect((await asha.get("/api/student/home").expect(200)).body.requests).toBe(1);
    await asha.post(`/api/student/requests/${made.id}`).send({ value: "banana" }).expect(422);
    await asha.post(`/api/student/requests/${made.id}`).send({ value: 99 }).expect(422);
    const done = (await asha.post(`/api/student/requests/${made.id}`).send({ value: 8 }).expect(200)).body;
    expect(done).toMatchObject({ answered: true, value: 8 });
    expect((await asha.get("/api/student/home").expect(200)).body.requests).toBe(0);
    // A changed answer overwrites until it closes.
    await asha.post(`/api/student/requests/${made.id}`).send({ value: 9 }).expect(200);
    const row = await prisma.studentFieldValue.findFirstOrThrow({ where: { studentId: c.asha.id, fieldId: age.id } });
    expect(row.updatedBy).toBe((await prisma.studentAccount.findFirstOrThrow({ where: { studentId: c.asha.id } })).userId);
    const audit = await prisma.auditLog.findMany({ where: { action: { in: ["student.update", "fieldRequest.answer"] } } });
    expect(audit.length).toBeGreaterThan(0);
    expect(JSON.stringify(audit.map((a) => a.detail))).not.toMatch(/\b9\b|\b8\b/);
  });

  it("a field students were asked for cannot be deleted, only archived", async () => {
    const { c, hobby } = await setup();
    await ask(c.dev, { fieldId: hobby.id }).expect(201);
    const res = await c.dev.delete(`/api/student-fields/${hobby.id}`).expect(409);
    expect(JSON.stringify(res.body)).toMatch(/asked to fill in/);
  });

  it("asks for a built-in detail (address) and writes the student's own row, nobody else's", async () => {
    const { c, asha } = await setup();
    const address = await prisma.studentField.findFirstOrThrow({ where: { builtIn: "address" } });
    const made = (await ask(c.dev, { fieldId: address.id }).expect(201)).body;
    const others = await prisma.student.findMany({ where: { id: { not: c.asha.id } }, select: { id: true, address: true } });
    const done = (await asha.post(`/api/student/requests/${made.id}`).send({ value: "  12 Station Road, Rivertown " }).expect(200)).body;
    expect(done).toMatchObject({ answered: true, value: "12 Station Road, Rivertown" });
    expect((await prisma.student.findUniqueOrThrow({ where: { id: c.asha.id } })).address).toBe("12 Station Road, Rivertown");
    expect(await prisma.student.findMany({ where: { id: { not: c.asha.id } }, select: { id: true, address: true } })).toEqual(others);
    const progress = (await c.dev.get(`/api/notice-board/requests/${made.id}/progress`).expect(200)).body;
    expect(progress).toMatchObject({ answered: 1 });
  });

  it("refuses a closed, expired, other-class or archived request, and ignores a field id in the body", async () => {
    const { c, hobby, asha } = await setup();
    const other = await field(c.dev, { label: "Pet", kind: "TEXT" });
    const forOther = (await ask(c.office, { fieldId: hobby.id, everyone: false, classes: [c.b.id] }).expect(201)).body;
    await asha.post(`/api/student/requests/${forOther.id}`).send({ value: "Chess" }).expect(404);
    expect((await asha.get("/api/student/requests").expect(200)).body.requests).toEqual([]);

    const closed = (await ask(c.office, { fieldId: hobby.id }).expect(201)).body;
    await c.office.post(`/api/notice-board/requests/${closed.id}/close`).expect(200);
    await asha.post(`/api/student/requests/${closed.id}`).send({ value: "Chess" }).expect(409);

    const expiring = (await ask(c.office, { fieldId: hobby.id, until: new Date(Date.now() + 5 * 86400_000).toISOString().slice(0, 10) }).expect(201)).body;
    await prisma.fieldRequest.update({ where: { id: expiring.id }, data: { until: "2020-01-01" } });
    await asha.post(`/api/student/requests/${expiring.id}`).send({ value: "Chess" }).expect(409);

    // A body field id changes nothing: only the request's own field is written.
    const live = (await ask(c.office, { fieldId: hobby.id }).expect(201)).body;
    await asha.post(`/api/student/requests/${live.id}`).send({ value: "Chess", fieldId: other.id }).expect(200);
    expect(await prisma.studentFieldValue.count({ where: { fieldId: other.id } })).toBe(0);
    expect(await prisma.studentFieldValue.count({ where: { fieldId: hobby.id } })).toBe(1);

    await asha.post("/api/student/requests/not-a-request").send({ value: "x" }).expect(404);
    await prisma.studentField.update({ where: { id: hobby.id }, data: { archivedAt: new Date() } });
    await asha.post(`/api/student/requests/${live.id}`).send({ value: "Go" }).expect(409);
  });

  it("view as refuses an answer; a staff session cannot write a student's value", async () => {
    const { c, hobby } = await setup();
    const made = (await ask(c.office, { fieldId: hobby.id }).expect(201)).body;
    const v = (await c.dev.post(`/api/student-accounts/${c.asha.id}/view-as`).expect(200)).body;
    const request = (await import("supertest")).default;
    await request(app).post(`/api/student/requests/${made.id}`).set("Authorization", `Bearer ${v.token}`).send({ value: "Impersonated" }).expect(403);
    await c.office.post(`/api/student/requests/${made.id}`).send({ value: "Staff" }).expect(403);
    expect(await prisma.studentFieldValue.count()).toBe(0);
  });

  it("limits answers per hour", async () => {
    const { c, hobby, asha } = await setup();
    const made = (await ask(c.office, { fieldId: hobby.id }).expect(201)).body;
    let last = 200;
    for (let i = 0; i < 40 && last === 200; i++) last = (await asha.post(`/api/student/requests/${made.id}`).send({ value: `v${i}` })).status;
    expect(last).toBe(429);
  });

  it("answers never reach the log", async () => {
    const { c, hobby, asha } = await setup();
    const made = (await ask(c.office, { fieldId: hobby.id }).expect(201)).body;
    await asha.post(`/api/student/requests/${made.id}`).send({ value: "SECRET-HOBBY-VALUE" }).expect(200);
    await asha.get("/api/student/requests").expect(200);
    expect(JSON.stringify(recent())).not.toContain("SECRET-HOBBY-VALUE");
  });
});

describe("date of birth", () => {
  const dobField = () => prisma.studentField.findFirstOrThrow({ where: { builtIn: "dateOfBirth" } });
  const standing = async () => {
    await ensureBirthDateRequest();
    return prisma.fieldRequest.findFirstOrThrow({ where: { field: { builtIn: "dateOfBirth" }, closedAt: null } });
  };

  it("makes exactly one open must-answer request for everyone, called System", async () => {
    await setup();
    await ensureBirthDateRequest();
    await ensureBirthDateRequest();
    const rows = await prisma.fieldRequest.findMany({ where: { field: { builtIn: "dateOfBirth" } } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ everyone: true, mandatory: true, createdByName: "System", closedAt: null });
    expect(await dobField()).toMatchObject({ kind: "DATE", private: true });
  });

  it("cannot be closed while the field is required", async () => {
    const { c } = await setup();
    const r = await standing();
    await prisma.studentField.update({ where: { id: r.fieldId }, data: { required: true } });
    const res = await c.dev.post(`/api/notice-board/requests/${r.id}/close`).expect(409);
    expect(res.body.error.message).toBe("Date of birth is asked of every student, so this request stays open");
    expect((await prisma.fieldRequest.findUniqueOrThrow({ where: { id: r.id } })).closedAt).toBeNull();
  });

  it("a student gives it once, exactly as typed, and cannot change it", async () => {
    const { c, asha } = await setup();
    const r = await standing();
    const open = (await asha.get("/api/student/requests").expect(200)).body.requests;
    expect(open[0]).toMatchObject({ id: r.id, mandatory: true, answered: false, field: { kind: "DATE" } });
    await asha.post(`/api/student/requests/${r.id}`).send({ value: "2006-01-01" }).expect(200);
    expect(await birthDateOf(c.asha.id)).toBe("2006-01-01");
    const again = await asha.post(`/api/student/requests/${r.id}`).send({ value: "2006-02-02" }).expect(409);
    expect(again.body.error.message).toBe("Ask the office to change your date of birth.");
    await asha.post(`/api/student/requests/${r.id}`).send({ value: null }).expect(409);
    expect(await birthDateOf(c.asha.id)).toBe("2006-01-01");
    expect(await birthDateOf(c.bina.id)).toBeNull();
  });

  it("round-trips the first and last day of a year", async () => {
    const { c } = await setup();
    const r = await standing();
    const bina = await studentClient(app, c.bina.id);
    const chand = await studentClient(app, c.chand.id);
    await bina.post(`/api/student/requests/${r.id}`).send({ value: "2006-12-31" }).expect(200);
    await chand.post(`/api/student/requests/${r.id}`).send({ value: "2006-01-01" }).expect(200);
    expect(await birthDateOf(c.bina.id)).toBe("2006-12-31");
    expect(await birthDateOf(c.chand.id)).toBe("2006-01-01");
    expect((await prisma.student.findUniqueOrThrow({ where: { id: c.bina.id } })).dateOfBirth?.toISOString()).toBe("2006-12-31T00:00:00.000Z");
    const shown = (await bina.get("/api/student/requests").expect(200)).body.requests[0];
    expect(shown).toMatchObject({ answered: true, value: "2006-12-31" });
  });

  it("refuses a date in the future, before 1940, and nonsense", async () => {
    const { asha } = await setup();
    const r = await standing();
    const tomorrow = new Date(Date.now() + 86_400_000 + 12 * 3600_000).toISOString().slice(0, 10);
    await asha.post(`/api/student/requests/${r.id}`).send({ value: tomorrow }).expect(422);
    await asha.post(`/api/student/requests/${r.id}`).send({ value: "1939-12-31" }).expect(422);
    await asha.post(`/api/student/requests/${r.id}`).send({ value: "2006-02-30" }).expect(422);
    await asha.post(`/api/student/requests/${r.id}`).send({ value: "banana" }).expect(422);
    await asha.post(`/api/student/requests/${r.id}`).send({ value: "1940-01-01" }).expect(200);
  });

  it("the office can mark a request must-answer; the default is a normal ask", async () => {
    const { c, hobby, asha } = await setup();
    await ask(c.office, { fieldId: hobby.id }).expect(201);
    expect((await asha.get("/api/student/requests").expect(200)).body.requests[0].mandatory).toBe(false);
    const must = (await ask(c.dev, { fieldId: hobby.id, mandatory: true }).expect(201)).body;
    expect(must.mandatory).toBe(true);
    const list = (await asha.get("/api/student/requests").expect(200)).body.requests;
    expect(list.find((x: { id: string }) => x.id === must.id).mandatory).toBe(true);
    expect((await c.office.get("/api/notice-board/requests").expect(200)).body.requests.some((x: { mandatory: boolean }) => x.mandatory)).toBe(true);
  });

  it("the office changes it with the contacts permission; a reader without it never sees it", async () => {
    const { c } = await setup();
    const f = await dobField();
    const done = (await c.dev.patch(`/api/students/${c.asha.id}`).send({ fields: { [f.id]: "2005-05-05" } }).expect(200)).body;
    expect(done.details.dateOfBirth).toBe("2005-05-05");
    expect(done.fields[f.id]).toBe("2005-05-05");
    await c.dev.patch(`/api/students/${c.asha.id}`).send({ dateOfBirth: "2005-06-06" }).expect(200);
    expect(await birthDateOf(c.asha.id)).toBe("2005-06-06");
    await prisma.role.create({ data: { key: "deskonly", name: "Desk", permissions: { create: [{ permissionKey: "students.read" }, { permissionKey: "students.manage" }] } } });
    const desk = await account("desk", "deskonly");
    await prisma.user.update({ where: { id: desk.id }, data: { passwordHash: await hashPassword("desk12345") } });
    const clerk = await authed(app, "desk", "desk12345");
    expect(JSON.stringify((await clerk.get("/api/students").expect(200)).body)).not.toContain("2005-06-06");
    expect(JSON.stringify((await clerk.get(`/api/students/${c.asha.id}/profile`).expect(200)).body)).not.toContain("2005-06-06");
    const edited = (await clerk.patch(`/api/students/${c.asha.id}`).send({ name: "Asha K" }).expect(200)).body;
    expect(JSON.stringify(edited)).not.toContain("2005");
  });

  it("is in no audit row, history entry or log line", async () => {
    const { c, asha } = await setup();
    const r = await standing();
    await asha.post(`/api/student/requests/${r.id}`).send({ value: "2006-01-01" }).expect(200);
    const f = await dobField();
    await c.dev.patch(`/api/students/${c.bina.id}`).send({ fields: { [f.id]: "2006-12-31" } }).expect(200);
    await c.dev.patch(`/api/students/${c.chand.id}`).send({ dateOfBirth: "2006-07-07" }).expect(200);
    expect(JSON.stringify(await prisma.auditLog.findMany())).not.toMatch(/2006-/);
    expect(JSON.stringify(await prisma.changeSet.findMany())).not.toMatch(/2006-/);
    expect(JSON.stringify(await prisma.changeItem.findMany())).not.toMatch(/2006-/);
    expect(JSON.stringify(recent())).not.toMatch(/2006-/);
    expect(JSON.stringify((await c.dev.get("/api/history").expect(200)).body)).not.toMatch(/2006-/);
  });
});
