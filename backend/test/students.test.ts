import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { resetDomain, authed, prisma } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { account, publishSmallWeek } from "./weekFixture.js";
import { hashPassword } from "../src/auth/password.js";
import { resetQrAttempts } from "../src/http/routes/auth.js";
import { checkJoinedYear, formatRollNo, joinedYearFor, makeRollNo, parseRollNo, sessionYear, tidyRollNo } from "../src/services/rollNo.js";
import { changedDetails, cleanDetails, cleanPhone } from "../src/services/studentDetails.js";
import { syncCatalog } from "../src/services/classCatalog.js";
import { currentKeyVersion, deriveCode, deriveSecret, hasKey } from "../src/auth/qrKeys.js";
import { randomUUID } from "node:crypto";
import { studentCode } from "@core";
import { hashToken } from "../src/auth/tokens.js";
import { issueQr } from "../src/services/qr.js";
import { makePass } from "../src/services/studentPass.js";

const app = createApp();
beforeEach(async () => {
  resetQrAttempts();
  await resetDomain();
});

async function login(name: string, role: string) {
  const u = await account(name, role);
  await prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(`${name}12345`) } });
  return authed(app, name, `${name}12345`);
}

/** The real college shape in small: BCA years 1–3 with 4, 4 and 3 letters, B.Com year 1 with 2. */
async function classes() {
  const bca = await prisma.stream.create({ data: { code: "BCA", name: "BCA", durationYears: 3 } });
  const bcom = await prisma.stream.create({ data: { code: "BCOM", name: "B.Com", durationYears: 3 } });
  const make = async (streamId: string, yearNumber: number, labels: string[]) =>
    Promise.all(labels.map((label) => prisma.section.create({ data: { streamId, yearNumber, label } })));
  const [bca1] = await Promise.all([make(bca.id, 1, ["A", "B", "C", "D"]), make(bca.id, 2, ["A", "B", "C", "D"]), make(bca.id, 3, ["A", "B", "C"])]);
  const [bcom1] = await Promise.all([make(bcom.id, 1, ["A", "B"])]);
  return { bcaA: bca1[0], bcaB: bca1[1], bcomA: bcom1[0] };
}

/** The session now running, and the roll numbers it hands out: the first BCA student of a first-year class is 26BCA001 in 2026. */
const SESSION = sessionYear(new Date().toISOString().slice(0, 10));
const YY = String(SESSION % 100).padStart(2, "0");
const RN = (n: number, stream = "BCA", yy = YY) => `${yy}${stream}${String(n).padStart(3, "0")}`;
const U1 = RN(1).toLowerCase();

/** A student with no roll number: the system makes it. */
const asha = (sectionId: string) => ({ name: "Asha Kumari", sectionId });

describe("roll numbers", () => {
  it("reads 26BCA235 as the year, the stream and the number", () => {
    expect(parseRollNo("26BCA235")).toEqual({ rollNo: "26BCA235", admissionYear: 2026, streamCode: "BCA", serial: 235 });
    expect(parseRollNo(" 26-bca 235 ").rollNo).toBe("26BCA235");
    expect(parseRollNo("26BCOM7").rollNo).toBe("26BCOM007");
    expect(parseRollNo("26BCOM1042").serial).toBe(1042);
  });
  it("says plainly what is wrong", () => {
    for (const bad of ["", "BCA235", "26235", "26BCA", "26BCA000", "2026BCA235", "26B235"]) {
      expect(() => parseRollNo(bad), bad).toThrow();
    }
  });
  it("works out the year joined from the session and the year of study", () => {
    expect(sessionYear("2026-10-07")).toBe(2026);
    expect(sessionYear("2027-01-15")).toBe(2026);
    expect(sessionYear("2026-06-01")).toBe(2026);
    expect(sessionYear("2026-05-31")).toBe(2025);
    expect([1, 2, 3].map((y) => joinedYearFor(2026, y))).toEqual([2026, 2025, 2024]);
    expect(() => checkJoinedYear(2033, 2026)).toThrow();
    expect(() => checkJoinedYear(2019, 2026)).toThrow();
    expect(() => checkJoinedYear(2026.5, 2026)).toThrow();
  });
  it("will not make a roll number it cannot read back", () => {
    expect(makeRollNo(2026, "BCA", 7)).toBe("26BCA007");
    expect(() => makeRollNo(2026, "B.C.A", 7)).toThrow();
    expect(() => makeRollNo(2026, "BCA", 100000)).toThrow();
    expect(() => makeRollNo(2026, "BCA", 0)).toThrow();
  });
  it("makes the text from its parts and tidies typed text", () => {
    expect(formatRollNo(2026, "BCA", 5)).toBe("26BCA005");
    expect(tidyRollNo("26 bca-235")).toBe("26BCA235");
  });
});

describe("personal details", () => {
  it("tidies phone numbers and never cuts a real number that starts 91", () => {
    expect(cleanPhone("+91 98765 43210")).toBe("9876543210");
    expect(cleanPhone("098765-43210")).toBe("9876543210");
    expect(cleanPhone("9123456789")).toBe("9123456789");
    for (const bad of ["12345", "5876543210", "98765432101234", "abcdefghij"]) expect(() => cleanPhone(bad), bad).toThrow();
  });
  it("tells a blank (clear it) from a missing one (leave it), and names only what changed", () => {
    const out = cleanDetails({ phone: "", email: "A@B.COM" });
    expect(out).toEqual({ phone: null, email: "a@b.com" });
    expect("address" in out).toBe(false);
    const before = { phone: "9876543210", email: "a@b.com", fatherPhone: null, motherPhone: null, bloodGroup: null, address: null, fatherName: null, dateOfBirth: null };
    expect(changedDetails(before, out)).toEqual(["phone"]);
  });
});

describe("the class catalogue", () => {
  it("is filled from the published timetable, once, and never doubled", async () => {
    await publishSmallWeek();
    const first = await syncCatalog();
    expect(first).toMatchObject({ streamsAdded: 1, sectionsAdded: 1, sectionsRetired: 0 });
    expect(await syncCatalog()).toMatchObject({ streamsAdded: 0, sectionsAdded: 0, sectionsRetired: 0, sectionsRestored: 0 });
    const sec = await prisma.section.findFirstOrThrow({ include: { stream: true } });
    expect([sec.stream.code, sec.yearNumber, sec.label]).toEqual(["BCA", 1, "A"]);
  });

  it("retires a class the timetable no longer has, keeps it, and restores it when it returns", async () => {
    const tt = await publishSmallWeek();
    await syncCatalog();
    const config = tt.config as { sections: unknown[] };
    await prisma.timetable.update({ where: { id: tt.id }, data: { config: { ...config, sections: [] } as never, version: { increment: 1 } } });
    expect(await syncCatalog()).toMatchObject({ sectionsRetired: 1 });
    expect((await prisma.section.findFirstOrThrow()).retiredAt).not.toBeNull();
    await prisma.timetable.update({ where: { id: tt.id }, data: { config: config as never, version: { increment: 1 } } });
    expect(await syncCatalog()).toMatchObject({ sectionsRestored: 1 });
    expect((await prisma.section.findFirstOrThrow()).retiredAt).toBeNull();
  });

  it("lists the letters that exist for each stream and year", async () => {
    await classes();
    const dev = await authed(app);
    const list = (await dev.get("/api/students/classes").expect(200)).body;
    const bca = list.find((s: { code: string }) => s.code === "BCA");
    const letters = (y: number) => bca.years.find((x: { year: number }) => x.year === y).sections.map((s: { label: string }) => s.label);
    expect(letters(1)).toEqual(["A", "B", "C", "D"]);
    expect(letters(3)).toEqual(["A", "B", "C"]);
    expect(list.find((s: { code: string }) => s.code === "BCOM").years).toHaveLength(1);
  });
});

describe("students", () => {
  it("adds a student by class alone: the system makes the roll number; the registrar adds too, a teacher may not even look", async () => {
    const { bcaA } = await classes();
    const dev = await authed(app);
    const office = await login("office", "registrar");
    const teacher = await login("sara", "teacher");
    const made = await dev.post("/api/students").send(asha(bcaA.id)).expect(201);
    expect(made.body).toMatchObject({ rollNo: RN(1), admissionYear: SESSION, serial: 1, streamCode: "BCA", year: 1, section: "A", status: "ACTIVE", account: null });
    const second = await office.post("/api/students").send({ name: "Ravi", sectionId: bcaA.id }).expect(201);
    expect(second.body.rollNo).toBe(RN(2));
    expect((await office.get("/api/students").expect(200)).body).toHaveLength(2);
    await teacher.get("/api/students").expect(403);
    await teacher.post("/api/students").send(asha(bcaA.id)).expect(403);
  });

  it("hands out the next number for the year joined, across every stream, and never reuses one", async () => {
    const { bcaA, bcomA } = await classes();
    const dev = await authed(app);
    const one = (await dev.post("/api/students").send(asha(bcaA.id)).expect(201)).body;
    const two = (await dev.post("/api/students").send({ name: "Ravi", sectionId: bcomA.id }).expect(201)).body;
    const three = (await dev.post("/api/students").send({ name: "Om", sectionId: bcaA.id }).expect(201)).body;
    expect([one.rollNo, two.rollNo, three.rollNo]).toEqual([RN(1), RN(2, "BCOM"), RN(3)]);
    // A student who joined last session counts in last session's numbers.
    const earlier = (await dev.post("/api/students").send({ name: "Meena", sectionId: bcaA.id, admissionYear: SESSION - 1 }).expect(201)).body;
    expect(earlier.rollNo).toBe(RN(1, "BCA", String((SESSION - 1) % 100).padStart(2, "0")));
    // Leaving does not free a number.
    await dev.post(`/api/students/${three.id}/status`).send({ status: "LEFT" }).expect(200);
    const four = (await dev.post("/api/students").send({ name: "Zoya", sectionId: bcaA.id }).expect(201)).body;
    expect(four.rollNo).toBe(RN(4));
  });

  it("a second-year class joins the year before, unless a year is given", async () => {
    await classes();
    const dev = await authed(app);
    const bca = (await dev.get("/api/students/classes").expect(200)).body.find((s: { code: string }) => s.code === "BCA");
    const second = bca.years.find((y: { year: number }) => y.year === 2).sections[0].id;
    const s = (await dev.post("/api/students").send({ name: "Second Year", sectionId: second }).expect(201)).body;
    expect(s).toMatchObject({ admissionYear: SESSION - 1, year: 2 });
    expect(s.rollNo).toBe(RN(1, "BCA", String((SESSION - 1) % 100).padStart(2, "0")));
  });

  it("many people adding at the same moment each get a different number", async () => {
    const { bcaA } = await classes();
    const dev = await authed(app);
    const made = await Promise.all(Array.from({ length: 12 }, (_, i) => dev.post("/api/students").send({ name: `Rush ${i}`, sectionId: bcaA.id })));
    expect(made.map((r) => r.status)).toEqual(Array(12).fill(201));
    const serials = made.map((r) => r.body.serial).sort((x, y) => x - y);
    expect(serials).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
  });

  it("refuses bad input, and a roll number sent by hand is not accepted at all", async () => {
    const { bcaA } = await classes();
    const dev = await authed(app);
    await dev.post("/api/students").send({ ...asha(bcaA.id), rollNo: "26BCA235" }).expect(422);
    await dev.post("/api/students").send({ ...asha(bcaA.id), name: "  " }).expect(422);
    await dev.post("/api/students").send({ ...asha(bcaA.id), sectionId: "nope" }).expect(422);
    await dev.post("/api/students").send({ ...asha(bcaA.id), admissionYear: SESSION + 5 }).expect(422);
    await dev.post("/api/students").send({ ...asha(bcaA.id), admissionYear: 1999 }).expect(422);
    await dev.post("/api/students").send({ ...asha(bcaA.id), phone: "12345" }).expect(422);
    await dev.post("/api/students").send({ ...asha(bcaA.id), bloodGroup: "Z+" }).expect(422);
    await dev.post("/api/students").send({ ...asha(bcaA.id), email: "not an email" }).expect(422);
    expect(await prisma.student.count()).toBe(0);
  });

  it("keeps the personal details on the student, tidied, and they can all be changed or cleared later", async () => {
    const { bcaA } = await classes();
    const dev = await authed(app);
    const s = (await dev.post("/api/students").send({
      ...asha(bcaA.id), phone: "+91 98765 43210", email: " Asha@Example.com ", fatherPhone: "09876543211", motherPhone: "98765-43212",
      bloodGroup: "o positive", address: "  12 Lake Road \n\n  Ranchi  ", fatherName: "  Ramesh   Kumar Prasad ",
    }).expect(201)).body;
    expect(s.details).toEqual({ phone: "9876543210", email: "asha@example.com", fatherPhone: "9876543211", motherPhone: "9876543212", bloodGroup: "O+", address: "12 Lake Road\nRanchi", fatherName: "Ramesh Kumar Prasad", dateOfBirth: null });
    // A name is letters, spaces and . ' - only: no numbers, no markup.
    await dev.patch(`/api/students/${s.id}`).send({ fatherName: "<b>Ramesh</b>" }).expect(422);
    await dev.patch(`/api/students/${s.id}`).send({ fatherName: "Ramesh 2" }).expect(422);
    expect((await dev.patch(`/api/students/${s.id}`).send({ fatherName: "Rāmesh D'Souza-Prasad" }).expect(200)).body.details.fatherName).toBe("Rāmesh D'Souza-Prasad");
    // Change one, leave the rest, clear another.
    const fixed = (await dev.patch(`/api/students/${s.id}`).send({ phone: "9000011111", motherPhone: "" }).expect(200)).body;
    expect(fixed.details).toMatchObject({ phone: "9000011111", motherPhone: null, fatherPhone: "9876543211", email: "asha@example.com" });
    // A detail that is not valid changes nothing.
    await dev.patch(`/api/students/${s.id}`).send({ phone: "9000011111", fatherPhone: "123" }).expect(422);
    expect((await dev.get("/api/students").expect(200)).body[0].details.fatherPhone).toBe("9876543211");
    // The audit says which details changed, never what they were.
    const log = JSON.stringify((await dev.get("/api/audit?action=student.").expect(200)).body);
    expect(log).toContain('"fields"');
    expect(log).not.toContain("9000011111");
    expect(log).not.toContain("asha@example.com");
    expect(log).not.toContain("Ramesh");
  });

  it("the roll number never changes: it cannot be sent, and a move, a rename or leaving keeps it", async () => {
    const { bcaA, bcaB } = await classes();
    const dev = await authed(app);
    const s = (await dev.post("/api/students").send(asha(bcaA.id)).expect(201)).body;
    await dev.patch(`/api/students/${s.id}`).send({ rollNo: RN(9) }).expect(422);
    await dev.patch(`/api/students/${s.id}`).send({ admissionYear: 2020 }).expect(422);
    await dev.patch(`/api/students/${s.id}`).send({ name: "Asha K", sectionId: bcaB.id }).expect(200);
    await dev.post(`/api/students/${s.id}/status`).send({ status: "LEFT" }).expect(200);
    await dev.post(`/api/students/${s.id}/status`).send({ status: "ACTIVE" }).expect(200);
    expect(await prisma.student.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({ rollNo: RN(1), serial: 1, admissionYear: SESSION });
  });

  it("contacts are seen and searched only with the contacts permission", async () => {
    const { bcaA } = await classes();
    const dev = await authed(app);
    const office = await login("office", "registrar");
    await dev.post("/api/students").send({ ...asha(bcaA.id), phone: "9876543210", email: "asha@example.com" }).expect(201);
    expect((await dev.get("/api/students?q=98765").expect(200)).body).toHaveLength(1);
    expect((await dev.get("/api/students?q=asha@example").expect(200)).body).toHaveLength(1);
    expect((await office.get("/api/students").expect(200)).body[0].details).toMatchObject({ phone: "9876543210" });
    // Take the permission away from the registrar: the details go, and so does searching by them.
    const role = await prisma.role.findUniqueOrThrow({ where: { key: "registrar" } });
    await prisma.rolePermission.delete({ where: { roleId_permissionKey: { roleId: role.id, permissionKey: "students.contacts" } } });
    const plain = (await office.get("/api/students?q=98765").expect(200)).body;
    expect(plain).toHaveLength(0);
    const all = (await office.get("/api/students").expect(200)).body;
    expect(all).toHaveLength(1);
    expect(all[0].details).toBeNull();
    expect(JSON.stringify(all)).not.toContain("9876543210");
  });

  it("filters by stream, year, class letter and the year joined, and says which years exist", async () => {
    const { bcaA, bcaB, bcomA } = await classes();
    const dev = await authed(app);
    await dev.post("/api/students").send({ name: "One", sectionId: bcaA.id }).expect(201);
    await dev.post("/api/students").send({ name: "Two", sectionId: bcaB.id }).expect(201);
    await dev.post("/api/students").send({ name: "Three", sectionId: bcomA.id }).expect(201);
    await dev.post("/api/students").send({ name: "Four", sectionId: bcaA.id, admissionYear: SESSION - 1 }).expect(201);
    const n = async (query: string) => (await dev.get(`/api/students?${query}`).expect(200)).body.length;
    expect(await n("stream=BCA")).toBe(3);
    expect(await n("section=A")).toBe(3);
    expect(await n("section=B")).toBe(1);
    expect(await n("stream=BCA&section=A")).toBe(2);
    expect(await n(`admissionYear=${SESSION - 1}`)).toBe(1);
    expect(await n(`stream=BCA&year=1&admissionYear=${SESSION}`)).toBe(2);
    expect((await dev.get("/api/students/facets").expect(200)).body).toEqual({ admissionYears: [SESSION, SESSION - 1] });
  });

  it("keeps the history when a student moves class, and corrects a same-day mistake", async () => {
    const { bcaA, bcaB } = await classes();
    const dev = await authed(app);
    const s = (await dev.post("/api/students").send(asha(bcaA.id)).expect(201)).body;
    await dev.patch(`/api/students/${s.id}`).send({ sectionId: bcaB.id }).expect(200);
    const rows = await prisma.studentPlacement.findMany({ where: { studentId: s.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sectionId: bcaB.id, toDay: null });
    // Pretend the first placement began last week: a move now must close it and open a new one.
    await prisma.studentPlacement.update({ where: { id: rows[0].id }, data: { fromDay: new Date("2026-09-01T00:00:00Z") } });
    await dev.patch(`/api/students/${s.id}`).send({ sectionId: bcaA.id }).expect(200);
    const after = await prisma.studentPlacement.findMany({ where: { studentId: s.id }, orderBy: { fromDay: "asc" } });
    expect(after.map((p) => [p.sectionId, p.endReason])).toEqual([[bcaB.id, "MOVED"], [bcaA.id, null]]);
    expect((await dev.get("/api/students").expect(200)).body[0]).toMatchObject({ section: "A" });
  });

  it("a profile shows the class history newest first, and contacts and the photo only to those who may see them", async () => {
    const { bcaA, bcaB } = await classes();
    const dev = await authed(app);
    const office = await login("office", "registrar");
    const s = (await dev.post("/api/students").send({ ...asha(bcaA.id), phone: "9876543210" }).expect(201)).body;
    const first = await prisma.studentPlacement.findFirstOrThrow({ where: { studentId: s.id } });
    await prisma.studentPlacement.update({ where: { id: first.id }, data: { fromDay: new Date("2026-07-01T00:00:00Z") } });
    await dev.patch(`/api/students/${s.id}`).send({ sectionId: bcaB.id }).expect(200);
    let p = (await dev.get(`/api/students/${s.id}/profile`).expect(200)).body;
    expect(p.student).toMatchObject({ id: s.id, name: "Asha Kumari", section: "B", details: { phone: "9876543210" } });
    expect(p.hasPhoto).toBe(false);
    expect(p.placements.map((x: { toDay: string | null; endReason: string | null }) => [x.toDay === null, x.endReason])).toEqual([[true, null], [false, "MOVED"]]);
    expect(p.placements[1].fromDay).toBe("2026-07-01");
    await prisma.studentPhoto.create({ data: { studentId: s.id, bytes: Buffer.from([1, 2, 3]), mime: "image/jpeg" } });
    p = (await dev.get(`/api/students/${s.id}/profile`).expect(200)).body;
    expect(p.hasPhoto).toBe(true);
    // Management (the registrar holds students.contacts) sees the student's own phone, on the profile and the list.
    const seen = (await office.get(`/api/students/${s.id}/profile`).expect(200)).body;
    expect(seen.student.details.phone).toBe("9876543210");
    expect(JSON.stringify((await office.get("/api/students").expect(200)).body)).toContain("9876543210");
    // Without the contacts permission: no details, and not even whether a photo is on file.
    const role = await prisma.role.findUniqueOrThrow({ where: { key: "registrar" } });
    await prisma.rolePermission.delete({ where: { roleId_permissionKey: { roleId: role.id, permissionKey: "students.contacts" } } });
    const plain = (await office.get(`/api/students/${s.id}/profile`).expect(200)).body;
    expect(plain.student.details).toBeNull();
    expect(plain.hasPhoto).toBeNull();
    expect(JSON.stringify(plain)).not.toContain("9876543210");
    expect(plain.placements).toHaveLength(2);
  });

  it("refuses a profile to a teacher, to nobody signed in, and for a student who does not exist", async () => {
    const { bcaA } = await classes();
    const dev = await authed(app);
    const teacher = await login("sara", "teacher");
    const s = (await dev.post("/api/students").send(asha(bcaA.id)).expect(201)).body;
    await teacher.get(`/api/students/${s.id}/profile`).expect(403);
    await request(app).get(`/api/students/${s.id}/profile`).expect(401);
    await dev.get("/api/students/no-such-student/profile").expect(404);
  });

  it("changing the name also changes their sign-in name, and the sign-in id stays the roll number", async () => {
    const { bcaA } = await classes();
    const dev = await authed(app);
    const s = (await dev.post("/api/students").send(asha(bcaA.id)).expect(201)).body;
    await dev.post(`/api/student-accounts/${s.id}/reset-password`).expect(200);
    const fixed = await dev.patch(`/api/students/${s.id}`).send({ name: "Asha K" }).expect(200);
    expect(fixed.body.account.username).toBe(U1);
    const user = await prisma.user.findUniqueOrThrow({ where: { username: U1 } });
    expect(user.name).toBe("Asha K");
  });

  it("records leaving with the date and reason, switches the sign-in off, and brings them back", async () => {
    const { bcaA, bcaB } = await classes();
    const dev = await authed(app);
    const s = (await dev.post("/api/students").send(asha(bcaA.id)).expect(201)).body;
    await dev.post(`/api/student-accounts/${s.id}/reset-password`).expect(200);
    await dev.post(`/api/students/${s.id}/status`).send({ status: "LEFT", on: "2999-01-01" }).expect(422);
    const left = await dev.post(`/api/students/${s.id}/status`).send({ status: "LEFT", reason: "Moved to another city" }).expect(200);
    expect(left.body).toMatchObject({ status: "LEFT", statusReason: "Moved to another city" });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: (await prisma.studentAccount.findUniqueOrThrow({ where: { studentId: s.id } })).userId } })).isActive).toBe(false);
    expect((await dev.get("/api/students").expect(200)).body).toHaveLength(0);
    expect((await dev.get("/api/students?status=left").expect(200)).body).toHaveLength(1);
    await dev.post(`/api/students/${s.id}/status`).send({ status: "PASSED_OUT" }).expect(422);
    await dev.patch(`/api/students/${s.id}`).send({ sectionId: bcaB.id }).expect(422);
    const back = await dev.post(`/api/students/${s.id}/status`).send({ status: "ACTIVE" }).expect(200);
    expect(back.body.status).toBe("ACTIVE");
    const open = await prisma.studentPlacement.findMany({ where: { studentId: s.id, toDay: null } });
    expect(open).toHaveLength(1);
    expect((await dev.get("/api/audit?action=student.").expect(200)).body.length).toBeGreaterThanOrEqual(3);
  });

  it("imports a class list: the system numbers every row in order and says what it gave", async () => {
    const { bcaA, bcomA } = await classes();
    const dev = await authed(app);
    await dev.post("/api/students").send(asha(bcaA.id)).expect(201);
    const done = await dev.post("/api/students/import").send({ students: [
      { name: "Ravi", stream: "BCA", year: 1, section: "a", phone: "9000000001" },
      { name: "", sectionId: bcaA.id },
      { name: "Om", sectionId: bcomA.id },
      { name: "Asha Kumari", sectionId: bcaA.id },
      { name: "Nowhere", stream: "BCA", year: 3, section: "Z" },
      { name: "Bad phone", sectionId: bcaA.id, phone: "12" },
      { name: "Meena", sectionId: bcaA.id },
    ] }).expect(200);
    expect(done.body.added).toBe(3);
    expect(done.body.skipped.map((x: { row: number }) => x.row)).toEqual([2, 4, 5, 6]);
    expect(done.body.made).toEqual([{ row: 1, rollNo: RN(2) }, { row: 3, rollNo: RN(3, "BCOM") }, { row: 7, rollNo: RN(4) }]);
    expect(await prisma.student.count()).toBe(4);
    expect(await prisma.studentPlacement.count({ where: { toDay: null } })).toBe(4);
    expect((await dev.get("/api/audit?action=student.import").expect(200)).body).toHaveLength(1);
    // Asking again with the same names adds nobody, unless same names are allowed.
    const again = await dev.post("/api/students/import").send({ students: [{ name: "Ravi", sectionId: bcaA.id }] }).expect(200);
    expect(again.body).toMatchObject({ added: 0 });
    const allowed = await dev.post("/api/students/import").send({ allowSameName: true, students: [{ name: "Ravi", sectionId: bcaA.id }] }).expect(200);
    expect(allowed.body.made).toEqual([{ row: 1, rollNo: RN(5) }]);
  });

  it("an old list that already has roll numbers keeps them, and new numbers carry on above the highest", async () => {
    const { bcaA } = await classes();
    const dev = await authed(app);
    const old = await dev.post("/api/students/import").send({ students: [
      { rollNo: RN(235), name: "Asha", sectionId: bcaA.id },
      { rollNo: RN(235), name: "Same number", sectionId: bcaA.id },
      { rollNo: RN(237, "BCOM"), name: "Wrong stream", sectionId: bcaA.id },
      { rollNo: RN(5000), name: "Far too high", sectionId: bcaA.id },
      { rollNo: "nonsense", name: "Unreadable", sectionId: bcaA.id },
    ] }).expect(200);
    expect(old.body.made).toEqual([{ row: 1, rollNo: RN(235) }]);
    expect(old.body.skipped.map((x: { row: number }) => x.row)).toEqual([2, 3, 4, 5]);
    const next = (await dev.post("/api/students").send({ name: "Newcomer", sectionId: bcaA.id }).expect(201)).body;
    expect(next.rollNo).toBe(RN(236));
    // Loading the same old list a second time adds nobody.
    const twice = await dev.post("/api/students/import").send({ students: [{ rollNo: RN(235), name: "Asha", sectionId: bcaA.id }] }).expect(200);
    expect(twice.body.added).toBe(0);
  });

  it("pages the list and finds by name or roll number", async () => {
    const { bcaA } = await classes();
    const dev = await authed(app);
    for (let i = 1; i <= 5; i++) await dev.post("/api/students").send({ name: `S${i}`, sectionId: bcaA.id }).expect(201);
    const first = (await dev.get("/api/students?limit=2").expect(200)).body;
    const next = (await dev.get(`/api/students?limit=2&before=${first[1].id}`).expect(200)).body;
    expect([...first, ...next].map((s: { rollNo: string }) => s.rollNo)).toEqual([RN(1), RN(2), RN(3), RN(4)]);
    expect((await dev.get("/api/students?q=s3").expect(200)).body).toHaveLength(1);
    expect((await dev.get(`/api/students?q=${RN(5).toLowerCase()}`).expect(200)).body).toHaveLength(1);
  });

  it("counts where students are", async () => {
    const { bcaA, bcaB } = await classes();
    const dev = await authed(app);
    await dev.post("/api/students").send(asha(bcaA.id)).expect(201);
    await dev.post("/api/students").send({ name: "Ravi", sectionId: bcaB.id }).expect(201);
    const where = (await dev.get("/api/students/where").expect(200)).body;
    expect(where.total).toBe(2);
    expect(where.places).toEqual(expect.arrayContaining([expect.objectContaining({ stream: "BCA", section: "A", count: 1 })]));
  });
});

describe("a student's sign-in and card", () => {
  it("the card is the student's code: shown again as is, and it signs them in, making the account the first time", async () => {
    const { bcaA } = await classes();
    const dev = await authed(app);
    const s = (await dev.post("/api/students").send(asha(bcaA.id)).expect(201)).body;
    expect((await dev.get(`/api/student-accounts/${s.id}/qr`).expect(200)).body).toMatchObject({ hasAccount: false, hasCredential: true, canShow: true, lastUsedAt: null });

    const card = (await dev.get(`/api/student-accounts/${s.id}/qr/card`).expect(200)).body.card;
    const printed = (await dev.get(`/api/student-codes?ids=${s.id}`).expect(200)).body;
    expect(card.payload).toBe(JSON.stringify(printed).match(/[0-9A-Z]{27}/)![0]);
    expect(card.cardCode.replace(/-/g, "")).toBe(card.payload);
    expect((await dev.get(`/api/student-accounts/${s.id}/qr/card`).expect(200)).body.card.payload).toBe(card.payload);
    expect((await dev.get("/api/audit?action=qr_view").expect(200)).body).toHaveLength(2);
    expect(await prisma.user.count({ where: { username: U1 } })).toBe(0);

    const login = await request(app).post("/api/auth/qr-login").send({ code: card.payload }).expect(200);
    expect(login.body.user).toMatchObject({ username: U1, role: { key: "student" }, mustChangePassword: false });
    expect(login.body.permissions).toEqual([]);
    const made = await prisma.auditLog.findFirstOrThrow({ where: { action: "student.account", targetId: s.id } });
    expect(made).toMatchObject({ actorUserId: null, detail: expect.objectContaining({ via: "card" }) });
    // The card session is not held for a password the student was never given.
    await request(app).get("/api/student/home").set("Authorization", `Bearer ${login.body.token}`).expect(200);
    // Typed by hand, lower case, with the dashes.
    await request(app).post("/api/auth/qr-login").send({ code: card.cardCode.toLowerCase() }).expect(200);
    expect(await prisma.user.count({ where: { username: U1 } })).toBe(1);
    const status = (await dev.get(`/api/student-accounts/${s.id}/qr`).expect(200)).body;
    expect(status.hasAccount).toBe(true);
    expect(status.lastUsedAt).not.toBeNull();
  });

  it("a new card stops the old one at sign-in and ends the sessions opened with it, not password ones", async () => {
    const { bcaA } = await classes();
    const dev = await authed(app);
    const s = (await dev.post("/api/students").send(asha(bcaA.id)).expect(201)).body;
    const old = (await dev.get(`/api/student-accounts/${s.id}/qr/card`).expect(200)).body.card;
    const pw = (await dev.post(`/api/student-accounts/${s.id}/reset-password`).expect(200)).body.password;
    const byCard = (await request(app).post("/api/auth/qr-login").send({ code: old.payload }).expect(200)).body.token;
    await request(app).get("/api/auth/me").set("Authorization", `Bearer ${byCard}`).expect(200);
    const byPassword = (await request(app).post("/api/auth/login").send({ username: U1, password: pw }).expect(200)).body.token;

    const fresh = (await dev.post(`/api/student-accounts/${s.id}/qr`).expect(200)).body;
    expect(fresh.payload).not.toBe(old.payload);
    expect(fresh.payload).toHaveLength(27);
    const refused = await request(app).post("/api/auth/qr-login").send({ code: old.payload }).expect(401);
    expect(refused.body.error.code).toBe("card_replaced");
    await request(app).get("/api/auth/me").set("Authorization", `Bearer ${byCard}`).expect(401);
    await request(app).get("/api/auth/me").set("Authorization", `Bearer ${byPassword}`).expect(200);
    // The password the office handed over still has to be changed before it opens anything; the card does not.
    expect((await request(app).get("/api/student/home").set("Authorization", `Bearer ${byPassword}`)).status).not.toBe(200);
    const again = (await request(app).post("/api/auth/qr-login").send({ code: fresh.payload }).expect(200)).body.token;
    await request(app).get("/api/student/home").set("Authorization", `Bearer ${again}`).expect(200);
    // There is nothing to cancel: a student always has their one code.
    await dev.delete(`/api/student-accounts/${s.id}/qr`).expect(404);
  });

  it("refuses a made-up signature, a roll number that is not ours and the old unsigned code alike, and makes no account", async () => {
    const { bcaA } = await classes();
    const dev = await authed(app);
    const s = (await dev.post("/api/students").send(asha(bcaA.id)).expect(201)).body;
    const code: string = (await dev.get(`/api/student-accounts/${s.id}/qr/card`).expect(200)).body.card.payload;
    const forged = code.slice(0, 26) + (code[26] === "A" ? "B" : "A");
    const stranger = makePass(RN(999), 1);
    const answers = [];
    for (const typed of [forged, stranger, code.slice(0, 18), studentCode(RN(1))]) {
      const r = await request(app).post("/api/auth/qr-login").send({ code: typed }).expect(401);
      answers.push(r.body.error.code);
    }
    expect(answers).toEqual(["card_unknown", "card_unknown", "card_unknown", "card_unknown"]);
    expect(await prisma.user.count({ where: { username: U1 } })).toBe(0);
    expect(await prisma.session.count({ where: { method: "card" } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { action: "qr_login_failed" } })).toBe(4);
  });

  it("a student who has left, or whose sign-in is switched off, cannot sign in with the card", async () => {
    const { bcaA } = await classes();
    const dev = await authed(app);
    const s = (await dev.post("/api/students").send(asha(bcaA.id)).expect(201)).body;
    const code: string = (await dev.get(`/api/student-accounts/${s.id}/qr/card`).expect(200)).body.card.payload;
    await request(app).post("/api/auth/qr-login").send({ code }).expect(200);
    await prisma.user.update({ where: { username: U1 }, data: { isActive: false } });
    expect((await request(app).post("/api/auth/qr-login").send({ code }).expect(401)).body.error.code).toBe("account_off");
    await prisma.user.update({ where: { username: U1 }, data: { isActive: true } });
    await dev.post(`/api/students/${s.id}/status`).send({ status: "LEFT", reason: "Moved" }).expect(200);
    await prisma.user.update({ where: { username: U1 }, data: { isActive: true } });
    expect((await request(app).post("/api/auth/qr-login").send({ code }).expect(401)).body.error.code).toBe("account_off");
  });

  it("a student never gets a second, staff-style card, and an old one of those no longer signs in", async () => {
    const { bcaA } = await classes();
    const dev = await authed(app);
    const s = (await dev.post("/api/students").send(asha(bcaA.id)).expect(201)).body;
    const code: string = (await dev.get(`/api/student-accounts/${s.id}/qr/card`).expect(200)).body.card.payload;
    const token = (await request(app).post("/api/auth/qr-login").send({ code }).expect(200)).body.token;
    await request(app).post("/api/auth/me/qr").set("Authorization", `Bearer ${token}`).expect(409);
    const uid = (await prisma.user.findUniqueOrThrow({ where: { username: U1 } })).id;
    await expect(issueQr(uid)).rejects.toThrow(/student QR code/);
    expect(await prisma.qrCredential.count({ where: { userId: uid } })).toBe(0);

    // A card made for a student the old way, before the code became their sign-in.
    const id = randomUUID();
    const v = currentKeyVersion();
    const secret = deriveSecret(v, id);
    await prisma.qrCredential.create({ data: { id, userId: uid, keyVersion: v, secretHash: hashToken(secret), codeHash: hashToken(deriveCode(v, id, "23456789ABCDEFGHJKMNPQRSTUVWXYZ", 12)) } });
    const r = await request(app).post("/api/auth/qr-login").send({ code: `CTS1:${id}.${secret}` }).expect(401);
    expect(r.body.error.code).toBe("card_replaced");
  });

  it("two people asking at once end with one account and a code that moved on twice", async () => {
    const { bcaA } = await classes();
    const dev = await authed(app);
    const s = (await dev.post("/api/students").send(asha(bcaA.id)).expect(201)).body;
    await Promise.all([dev.post(`/api/student-accounts/${s.id}/qr`), dev.post(`/api/student-accounts/${s.id}/qr`), dev.post(`/api/student-accounts/${s.id}/reset-password`)]);
    expect(await prisma.user.count({ where: { username: U1 } })).toBe(1);
    expect((await prisma.student.findUniqueOrThrow({ where: { id: s.id } })).codeIssue).toBe(3);
  });

  it("resets the password to a new random one and signs the student out", async () => {
    const { bcaA } = await classes();
    const dev = await authed(app);
    const s = (await dev.post("/api/students").send(asha(bcaA.id)).expect(201)).body;
    const r = (await dev.post(`/api/student-accounts/${s.id}/reset-password`).expect(200)).body;
    expect(r.username).toBe(U1);
    expect(r.password.length).toBeGreaterThanOrEqual(8);
    expect(r.password).not.toBe(`${U1}123`);
    await request(app).post("/api/auth/login").send({ username: r.username, password: r.password }).expect(200);
    await request(app).post("/api/auth/login").send({ username: r.username, password: `${U1}123` }).expect(401);
  });

  it("view as opens a short student session for the dev, and the student stays inside the student area", async () => {
    const { bcaA } = await classes();
    const dev = await authed(app);
    const s = (await dev.post("/api/students").send(asha(bcaA.id)).expect(201)).body;
    const v = (await dev.post(`/api/student-accounts/${s.id}/view-as`).expect(200)).body;
    expect(v.user.role.key).toBe("student");
    const session = await prisma.session.findFirstOrThrow({ where: { actorUserId: { not: null } } });
    expect(session.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(30 * 60_000);
    const as = (url: string) => request(app).get(url).set("Authorization", `Bearer ${v.token}`);
    await as("/api/students").expect(403);
    await as("/api/users").expect(403);
    await as("/api/timetables").expect(403);
    await as("/api/auth/me").expect(200);
    // The card belongs to the person: nobody gets it while viewing as someone else.
    await as("/api/auth/me/qr/card").expect(403);
  });

  it("the registrar may give cards and passwords; a teacher and a student account may not", async () => {
    const { bcaA } = await classes();
    const dev = await authed(app);
    const office = await login("office", "registrar");
    const teacher = await login("sara", "teacher");
    const s = (await dev.post("/api/students").send(asha(bcaA.id)).expect(201)).body;
    await office.post(`/api/student-accounts/${s.id}/qr`).expect(200);
    await office.post(`/api/student-accounts/${s.id}/reset-password`).expect(200);
    await teacher.post(`/api/student-accounts/${s.id}/qr`).expect(403);
    await teacher.get(`/api/student-accounts/${s.id}/qr/card`).expect(403);
  });

  it("a person sees their own card again from their own settings", async () => {
    const dev = await authed(app);
    const t = await account("sara", "teacher");
    await dev.post(`/api/users/${t.id}/qr`).expect(200);
    const sara = await login("sara2", "teacher");
    expect((await sara.get("/api/auth/me/qr/card").expect(200)).body.card).toBeNull();
    const mine = (await sara.post("/api/auth/me/qr").expect(200)).body;
    expect((await sara.get("/api/auth/me/qr/card").expect(200)).body.card.payload).toBe(mine.payload);
  });
});

describe("staff screens stay apart from students", () => {
  it("keeps students out of the staff list and refuses staff actions on them", async () => {
    const { bcaA } = await classes();
    const dev = await authed(app);
    const s = (await dev.post("/api/students").send(asha(bcaA.id)).expect(201)).body;
    await dev.post(`/api/student-accounts/${s.id}/reset-password`).expect(200);
    const users = (await dev.get("/api/users").expect(200)).body;
    expect(users.some((u: { username: string }) => u.username === U1)).toBe(false);
    const uid = (await prisma.user.findUniqueOrThrow({ where: { username: U1 } })).id;
    await dev.post(`/api/users/${uid}/reset-password`).expect(403);
    await dev.post(`/api/users/${uid}/qr`).expect(403);
    await dev.post(`/api/users/${uid}/deactivate`).expect(403);
  });

  it("the student role is locked", async () => {
    const dev = await authed(app);
    const role = await prisma.role.findUniqueOrThrow({ where: { key: "student" } });
    await dev.put(`/api/roles/${role.id}/permissions`).send({ permissions: ["students.read"] }).expect(403);
    await dev.delete(`/api/roles/${role.id}`).expect(403);
    await dev.patch(`/api/roles/${role.id}`).send({ name: "Pupils" }).expect(403);
    await dev.post("/api/users").send({ username: "sneaky", name: "Sneaky", roleId: role.id }).expect(403);
  });
});

describe("the card key", () => {
  it("is set, and the same key and id always give the same card", () => {
    expect(hasKey(currentKeyVersion())).toBe(true);
    expect(hasKey(99)).toBe(false);
    expect(deriveSecret(currentKeyVersion(), "abc")).toBe(deriveSecret(currentKeyVersion(), "abc"));
    expect(deriveSecret(currentKeyVersion(), "abc")).not.toBe(deriveSecret(currentKeyVersion(), "abd"));
    const alphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
    const code = deriveCode(currentKeyVersion(), "abc", alphabet, 12);
    expect(code).toHaveLength(12);
    expect([...code].every((c) => alphabet.includes(c))).toBe(true);
  });
});
