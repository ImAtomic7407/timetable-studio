import { beforeEach, describe, expect, it } from "vitest";
import { resetDomain, authed, prisma } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { account } from "./weekFixture.js";
import { hashPassword } from "../src/auth/password.js";

const app = createApp();
beforeEach(async () => {
  await resetDomain();
});

type Api = Awaited<ReturnType<typeof authed>>;

async function login(name: string, role: string) {
  const u = await account(name, role);
  await prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(`${name}12345`) } });
  return authed(app, name, `${name}12345`);
}

/** Someone in the office who adds and edits students but may not see contacts or decide clubs. */
async function manager(): Promise<Api> {
  await prisma.role.create({
    data: { key: "office", name: "Office", permissions: { create: [{ permissionKey: "students.read" }, { permissionKey: "students.manage" }] } },
  });
  return login("meena", "office");
}

async function bcaA() {
  const bca = await prisma.stream.create({ data: { code: "BCA", name: "BCA", durationYears: 3 } });
  return prisma.section.create({ data: { streamId: bca.id, yearNumber: 1, label: "A" } });
}

const field = async (dev: Api, body: Record<string, unknown>) => (await dev.post("/api/student-fields").send(body).expect(201)).body;
const addStudent = async (api: Api, sectionId: string, name: string, fields?: Record<string, unknown>) =>
  (await api.post("/api/students").send({ name, sectionId, ...(fields ? { fields } : {}) }).expect(201)).body;

describe("student fields: settings", () => {
  it("a value is saved, shown in its stored form, and survives a rename; the audit holds labels, never values", async () => {
    const dev = await authed(app);
    const sec = await bcaA();
    const aadhaar = await field(dev, { label: "Aadhaar number", kind: "TEXT", rules: { chars: "digits", groups: [4, 4, 4] }, private: true });
    expect(aadhaar).toMatchObject({ builtIn: null, kind: "TEXT", version: 1, rules: { chars: "digits", groups: [4, 4, 4] } });

    const s = await addStudent(dev, sec.id, "Asha Kumari", { [aadhaar.id]: "1234 5678 9012" });
    expect(s.fields[aadhaar.id]).toBe("123456789012");
    const bad = await dev.post("/api/students").send({ name: "Ravi", sectionId: sec.id, fields: { [aadhaar.id]: "1234" } }).expect(422);
    expect(bad.body.error.message).toBe("Aadhaar number must be 12 characters, like 1234 5678 9012");

    const renamed = await dev.patch(`/api/student-fields/${aadhaar.id}`).send({ version: 1, label: "Aadhaar" }).expect(200);
    expect(renamed.body).toMatchObject({ label: "Aadhaar", version: 2 });
    expect((await dev.get("/api/students").expect(200)).body[0].fields[aadhaar.id]).toBe("123456789012");

    await dev.patch(`/api/students/${s.id}`).send({ fields: { [aadhaar.id]: "9999 8888 7777" } }).expect(200);
    const audit = await prisma.auditLog.findMany({ where: { action: { in: ["studentField.create", "studentField.update", "student.update", "student.create"] } } });
    const text = JSON.stringify(audit.map((a) => a.detail));
    expect(text).toContain("Aadhaar");
    expect(text).not.toContain("123456789012");
    expect(text).not.toContain("999988887777");
    expect(audit.find((a) => a.action === "student.update")!.detail).toMatchObject({ fields: ["Aadhaar"] });
  });

  it("a stale version, a taken label, a kind change or a delete with answers is refused; archive and restore keep the answers", async () => {
    const dev = await authed(app);
    const sec = await bcaA();
    const hostel = await field(dev, { label: "Hostel", kind: "YES_NO" });
    await dev.patch(`/api/student-fields/${hostel.id}`).send({ version: 1, inHeading: true }).expect(200);
    const stale = await dev.patch(`/api/student-fields/${hostel.id}`).send({ version: 1, label: "Hostel room" }).expect(409);
    expect(stale.body.error.message).toMatch(/Reload/);
    await dev.post("/api/student-fields").send({ label: "hostel", kind: "TEXT" }).expect(409);

    const s = await addStudent(dev, sec.id, "Asha Kumari", { [hostel.id]: "yes" });
    expect(s.fields[hostel.id]).toBe(true);
    const kind = await dev.patch(`/api/student-fields/${hostel.id}`).send({ version: 2, kind: "TEXT" }).expect(409);
    expect(kind.body.error.message).toMatch(/Make a new field and archive this one/);
    await dev.delete(`/api/student-fields/${hostel.id}`).expect(409);

    await dev.post(`/api/student-fields/${hostel.id}/archive`).expect(200);
    expect((await dev.get("/api/student-fields").expect(200)).body.map((f: { id: string }) => f.id)).not.toContain(hostel.id);
    expect((await dev.get("/api/student-fields?archived=1").expect(200)).body.map((f: { id: string }) => f.id)).toEqual([hostel.id]);
    expect((await dev.get("/api/students").expect(200)).body[0].fields[hostel.id]).toBeUndefined();
    await dev.patch(`/api/students/${s.id}`).send({ fields: { [hostel.id]: "no" } }).expect(422);
    // The name is free again while the old field rests in the archive; bringing it back then clashes.
    const other = await field(dev, { label: "Hostel", kind: "TEXT" });
    await dev.post(`/api/student-fields/${hostel.id}/restore`).expect(409);
    await dev.delete(`/api/student-fields/${other.id}`).expect(200);
    await dev.post(`/api/student-fields/${hostel.id}/restore`).expect(200);
    expect((await dev.get("/api/students").expect(200)).body[0].fields[hostel.id]).toBe(true);

    // A field that never held an answer can change kind.
    const spare = await field(dev, { label: "Spare", kind: "TEXT" });
    expect((await dev.patch(`/api/student-fields/${spare.id}`).send({ version: 1, kind: "NUMBER" }).expect(200)).body).toMatchObject({ kind: "NUMBER", rules: { places: 0 } });
    await dev.get("/api/student-fields/nope/usage").expect(404);
  });

  it("built-in details can only be ordered, listed or made a must, and their values stay in the student's columns", async () => {
    const dev = await authed(app);
    const sec = await bcaA();
    const fields = (await dev.get("/api/student-fields").expect(200)).body as { id: string; builtIn: string | null; version: number }[];
    expect(fields.map((f) => f.builtIn)).toEqual(["phone", "email", "fatherPhone", "motherPhone", "bloodGroup", "address", "fatherName", "dateOfBirth"]);
    const phone = fields[0];
    await dev.patch(`/api/student-fields/${phone.id}`).send({ version: 1, label: "Mobile" }).expect(422);
    await dev.post(`/api/student-fields/${phone.id}/archive`).expect(422);
    await dev.patch(`/api/student-fields/${phone.id}`).send({ version: 1, showInList: true, required: true }).expect(200);

    await dev.post("/api/students").send({ name: "Ravi", sectionId: sec.id }).expect(422);
    const s = await addStudent(dev, sec.id, "Asha Kumari", { [phone.id]: "+91 98765 43210" });
    expect(s.details.phone).toBe("9876543210");
    expect(s.fields[phone.id]).toBe("9876543210");
    await dev.patch(`/api/students/${s.id}`).send({ fields: { [phone.id]: null } }).expect(422);
    // An edit that does not touch the phone is not held up by it.
    await dev.patch(`/api/students/${s.id}`).send({ name: "Asha K" }).expect(200);

    const ids = fields.map((f) => f.id).reverse();
    const ordered = (await dev.post("/api/student-fields/order").send({ ids }).expect(200)).body;
    expect(ordered.map((f: { builtIn: string }) => f.builtIn)[0]).toBe("dateOfBirth");
    await dev.post("/api/student-fields/order").send({ ids: ids.slice(1) }).expect(409);
  });

  it("must-be-filled is checked on add, import and when that field is edited; tighter rules count the answers that no longer fit", async () => {
    const dev = await authed(app);
    const sec = await bcaA();
    const marks = await field(dev, { label: "Class 12 marks", kind: "NUMBER", rules: { places: 1, lowest: 0, highest: 100 }, required: true });
    await dev.post("/api/students").send({ name: "Ravi", sectionId: sec.id }).expect(422);
    const a = await addStudent(dev, sec.id, "Asha", { [marks.id]: "91.5" });
    await addStudent(dev, sec.id, "Ravi", { [marks.id]: 64 });
    expect(a.fields[marks.id]).toBe(91.5);
    await dev.patch(`/api/students/${a.id}`).send({ fields: { [marks.id]: "" } }).expect(422);

    const imported = (await dev.post("/api/students/import").send({ students: [
      { name: "Bina", sectionId: sec.id, fields: { "class 12 MARKS": "77" } },
      { name: "Chetan", sectionId: sec.id },
      { name: "Deepa", sectionId: sec.id, fields: { "Shoe size": "7" } },
    ] }).expect(200)).body;
    expect(imported.added).toBe(1);
    expect(imported.skipped.map((s: { reason: string }) => s.reason)).toEqual(["Class 12 marks must be filled in", 'There is no student field called "Shoe size"']);
    const bina = (await dev.get("/api/students?q=Bina").expect(200)).body[0];
    expect(bina.fields[marks.id]).toBe(77);

    const tighter = (await dev.patch(`/api/student-fields/${marks.id}`).send({ version: 1, rules: { places: 1, lowest: 70, highest: 100 } }).expect(200)).body;
    expect(tighter.misfits).toBe(1);
    expect((await dev.get(`/api/student-fields/${marks.id}/usage`).expect(200)).body).toMatchObject({ filled: 3, students: 3, misfits: 1 });
    // The old answer stays as it was.
    expect((await dev.get("/api/students?q=Ravi").expect(200)).body[0].fields[marks.id]).toBe(64);
  });

  it("caps the columns shown in the list", async () => {
    const dev = await authed(app);
    for (let i = 1; i <= 6; i++) await field(dev, { label: `Column ${i}`, kind: "TEXT", showInList: true });
    const seventh = await dev.post("/api/student-fields").send({ label: "Column 7", kind: "TEXT", showInList: true }).expect(422);
    expect(seventh.body.error.message).toMatch(/At most 6 fields show in the list/);
    await dev.post("/api/student-fields").send({ label: "Odd", kind: "YES_NO", searchable: true }).expect(422);
    await dev.post("/api/student-fields").send({ label: "Odd", kind: "YES_NO", rules: { places: 2 } }).expect(422);
  });

  it("changing fields needs students.settings; reading them does not", async () => {
    const office = await manager();
    expect((await office.get("/api/student-fields").expect(200)).body).toHaveLength(8);
    await office.post("/api/student-fields").send({ label: "Hostel", kind: "YES_NO" }).expect(403);
  });
});

describe("student fields: choices, filters and privacy", () => {
  it("filters by a choice, yes/no and empty, with the count always matching the list", async () => {
    const dev = await authed(app);
    const sec = await bcaA();
    const lang = await field(dev, { label: "Second language", kind: "CHOICE", inHeading: true, options: [{ label: "Hindi" }, { label: "Bengali" }, { label: "Urdu" }] });
    const [hindi, bengali, urdu] = lang.options.map((o: { id: string }) => o.id);
    const hostel = await field(dev, { label: "Hostel", kind: "YES_NO", inHeading: true });
    await addStudent(dev, sec.id, "Asha", { [lang.id]: "Hindi", [hostel.id]: true });
    await addStudent(dev, sec.id, "Bina", { [lang.id]: bengali, [hostel.id]: false });
    await addStudent(dev, sec.id, "Chetan", { [lang.id]: [urdu] });
    await addStudent(dev, sec.id, "Deepa");

    const names = async (qs: string) => {
      const list = (await dev.get(`/api/students?${qs}`).expect(200)).body.map((s: { name: string }) => s.name);
      expect((await dev.get(`/api/students/count?${qs}`).expect(200)).body.total).toBe(list.length);
      return list.sort();
    };
    expect(await names(`cf=${lang.id}:${hindi}`)).toEqual(["Asha"]);
    expect(await names(`cf=${lang.id}:${hindi}&cf=${lang.id}:${urdu}`)).toEqual(["Asha", "Chetan"]);
    expect(await names(`cf=${lang.id}:${hindi}&cf=${lang.id}:${urdu}&cf=${hostel.id}:yes`)).toEqual(["Asha"]);
    expect(await names(`cf=${hostel.id}:no`)).toEqual(["Bina"]);
    expect(await names(`cf=${hostel.id}:empty`)).toEqual(["Chetan", "Deepa"]);
    expect(await names(`cf=${lang.id}:empty`)).toEqual(["Deepa"]);
    await dev.get(`/api/students?cf=${hostel.id}:maybe`).expect(422);
    await dev.get("/api/students?cf=nofield:yes").expect(404);

    // An answer no longer offered stays on the student who has it, but is not given again.
    await dev.patch(`/api/student-fields/${lang.id}/options/${urdu}`).send({ archived: true }).expect(200);
    const chetan = (await dev.get("/api/students?q=Chetan").expect(200)).body[0];
    await dev.patch(`/api/students/${chetan.id}`).send({ fields: { [lang.id]: [urdu] }, name: "Chetan Das" }).expect(200);
    const deepa = (await dev.get("/api/students?q=Deepa").expect(200)).body[0];
    await dev.patch(`/api/students/${deepa.id}`).send({ fields: { [lang.id]: urdu } }).expect(422);
    const usage = (await dev.get(`/api/student-fields/${lang.id}/usage`).expect(200)).body;
    expect(usage.perOption).toEqual({ [hindi]: 1, [bengali]: 1, [urdu]: 1 });
    expect(usage.filled).toBe(3);
  });

  it("private answers are withheld, not searchable and not filterable without the contacts permission", async () => {
    const dev = await authed(app);
    const office = await manager();
    const sec = await bcaA();
    const aadhaar = await field(dev, { label: "Aadhaar", kind: "TEXT", rules: { chars: "digits", groups: [4, 4, 4] }, searchable: true, private: true });
    const caste = await field(dev, { label: "Category", kind: "CHOICE", private: true, options: [{ label: "General" }, { label: "OBC" }] });
    const roll = await field(dev, { label: "Board roll", kind: "TEXT", searchable: true });
    await addStudent(dev, sec.id, "Asha", { [aadhaar.id]: "1234 5678 9012", [caste.id]: "OBC", [roll.id]: "BR-2290" });

    // Those who may see contacts find her by any searchable answer, typed with or without spaces.
    expect((await dev.get("/api/students?q=1234 5678").expect(200)).body).toHaveLength(1);
    expect((await dev.get("/api/students?q=br-2290").expect(200)).body).toHaveLength(1);

    const seen = (await office.get("/api/students").expect(200)).body[0];
    expect(seen.fields[aadhaar.id]).toBeUndefined();
    expect(seen.fields[caste.id]).toBeUndefined();
    expect(seen.fields[roll.id]).toBe("BR-2290");
    expect((await office.get("/api/students?q=123456789012").expect(200)).body).toHaveLength(0);
    expect((await office.get("/api/students?q=BR-2290").expect(200)).body).toHaveLength(1);
    await office.get(`/api/students?cf=${caste.id}:empty`).expect(403);
    await office.get(`/api/students/count?cf=${caste.id}:empty`).expect(403);
    // What a writer without contacts gets back has no private answers either.
    const edited = (await office.patch(`/api/students/${seen.id}`).send({ name: "Asha Kumari" }).expect(200)).body;
    expect(edited.details).toBeNull();
    expect(edited.fields[aadhaar.id]).toBeUndefined();
  });
});

describe("clubs and memberships", () => {
  async function clubSetup(rules: Record<string, unknown> = {}, capacity: number | null = 2) {
    const dev = await authed(app);
    const sec = await bcaA();
    const clubs = await field(dev, { label: "Clubs", kind: "MEMBERSHIP", rules, inHeading: true, options: [{ label: "Music club", capacity }, { label: "Drama club" }] });
    const [music, drama] = clubs.options.map((o: { id: string }) => o.id);
    return { dev, sec, clubs, music, drama };
  }

  it("a request waits, is confirmed by someone with students.memberships, and shows on the student and in the filters", async () => {
    const { dev, sec, clubs, music } = await clubSetup();
    const office = await manager();
    // Someone who decides club requests but may not ask for one (the registrar now does both).
    await prisma.role.create({
      data: { key: "clubdesk", name: "Club desk", permissions: { create: [{ permissionKey: "students.read" }, { permissionKey: "students.memberships" }] } },
    });
    const registrar = await login("rekha", "clubdesk");
    const a = await addStudent(dev, sec.id, "Asha");
    await addStudent(dev, sec.id, "Bina");

    await dev.post("/api/students").send({ name: "Ravi", sectionId: sec.id, fields: { [clubs.id]: music } }).expect(422);
    const asked = (await office.post("/api/memberships").send({ studentId: a.id, optionId: music }).expect(201)).body;
    expect(asked).toMatchObject({ state: "REQUESTED", option: "Music club", field: "Clubs", name: "Asha" });
    await registrar.post("/api/memberships").send({ studentId: a.id, optionId: music }).expect(403);
    await office.post(`/api/memberships/${asked.id}/confirm`).send({}).expect(403);

    const queue = (await registrar.get("/api/memberships?state=REQUESTED").expect(200)).body;
    expect(queue.map((m: { id: string }) => m.id)).toEqual([asked.id]);
    expect((await registrar.get("/api/memberships/count").expect(200)).body.total).toBe(1);
    expect((await dev.get(`/api/students?cf=${clubs.id}:waiting`).expect(200)).body.map((s: { name: string }) => s.name)).toEqual(["Asha"]);

    const done = (await registrar.post(`/api/memberships/${asked.id}/confirm`).send({ note: "Paid at the office" }).expect(200)).body;
    expect(done).toMatchObject({ state: "CONFIRMED", note: "Paid at the office" });
    await registrar.post(`/api/memberships/${asked.id}/confirm`).expect(409);
    const shown = (await dev.get(`/api/students?cf=${clubs.id}:${music}`).expect(200)).body;
    expect(shown.map((s: { name: string }) => s.name)).toEqual(["Asha"]);
    expect(shown[0].memberships).toEqual([{ id: asked.id, fieldId: clubs.id, optionId: music, state: "CONFIRMED" }]);
    expect((await dev.get(`/api/students?cf=${clubs.id}:empty`).expect(200)).body.map((s: { name: string }) => s.name)).toEqual(["Bina"]);
    expect((await dev.get(`/api/student-fields/${clubs.id}/usage`).expect(200)).body.perOption).toEqual({ [music]: 1 });

    // The note stays on the row; the audit only says one was given.
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "membership.confirm" } });
    expect(audit.detail).toMatchObject({ club: "Music club", state: "CONFIRMED", noteGiven: true });
    expect(JSON.stringify(audit.detail)).not.toContain("Paid");

    // Ending frees the seat; asking again after that is a new row.
    await registrar.post(`/api/memberships/${asked.id}/end`).expect(200);
    await registrar.post(`/api/memberships/${asked.id}/end`).expect(409);
    const again = (await dev.post("/api/memberships").send({ studentId: a.id, optionId: music }).expect(201)).body;
    expect(again.id).not.toBe(asked.id);
    await dev.post(`/api/memberships/${again.id}/decline`).send({ note: "Not this term" }).expect(200);
    expect((await dev.get(`/api/memberships?studentId=${a.id}&state=all`).expect(200)).body.map((m: { state: string }) => m.state)).toEqual(["ENDED", "DECLINED"]);
  });

  it("one club only, unless the field allows several; never the same club twice", async () => {
    const { dev, sec, music, drama } = await clubSetup();
    const a = await addStudent(dev, sec.id, "Asha");
    await dev.post("/api/memberships").send({ studentId: a.id, optionId: music }).expect(201);
    await dev.post("/api/memberships").send({ studentId: a.id, optionId: music }).expect(409);
    const one = await dev.post("/api/memberships").send({ studentId: a.id, optionId: drama }).expect(409);
    expect(one.body.error.message).toMatch(/one at a time/);
  });

  it("several clubs and no confirming: confirmed at once, until the club is full", async () => {
    const { dev, sec, music, drama } = await clubSetup({ several: true, needsConfirm: false }, 1);
    const a = await addStudent(dev, sec.id, "Asha");
    const b = await addStudent(dev, sec.id, "Bina");
    expect((await dev.post("/api/memberships").send({ studentId: a.id, optionId: music }).expect(201)).body.state).toBe("CONFIRMED");
    await dev.post("/api/memberships").send({ studentId: a.id, optionId: drama }).expect(201);
    const full = await dev.post("/api/memberships").send({ studentId: b.id, optionId: music }).expect(409);
    expect(full.body.error.message).toBe("Music club is full (1 of 1)");
  });

  it("two people confirming the last seat at once: exactly one gets it", async () => {
    const { dev, sec, music } = await clubSetup({}, 1);
    const ids: string[] = [];
    for (const name of ["Asha", "Bina", "Chetan"]) {
      const s = await addStudent(dev, sec.id, name);
      ids.push((await dev.post("/api/memberships").send({ studentId: s.id, optionId: music }).expect(201)).body.id);
    }
    const replies = await Promise.all(ids.map((id) => dev.post(`/api/memberships/${id}/confirm`).send({})));
    expect(replies.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(replies.find((r) => r.status === 409)!.body.error.message).toBe("Music club is full (1 of 1)");
    expect(await prisma.membership.count({ where: { optionId: music, state: "CONFIRMED" } })).toBe(1);
  });

  it("leaving the college ends memberships and declines waiting requests, freeing the seat", async () => {
    const { dev, sec, music, drama } = await clubSetup({ several: true }, 1);
    const a = await addStudent(dev, sec.id, "Asha");
    const b = await addStudent(dev, sec.id, "Bina");
    const m = (await dev.post("/api/memberships").send({ studentId: a.id, optionId: music }).expect(201)).body;
    await dev.post(`/api/memberships/${m.id}/confirm`).expect(200);
    const waiting = (await dev.post("/api/memberships").send({ studentId: a.id, optionId: drama }).expect(201)).body;
    const theirs = (await dev.post("/api/memberships").send({ studentId: b.id, optionId: music }).expect(201)).body;
    await dev.post(`/api/memberships/${theirs.id}/confirm`).expect(409);

    const left = (await dev.post(`/api/students/${a.id}/status`).send({ status: "LEFT", reason: "Moved away" }).expect(200)).body;
    expect(left.memberships).toEqual([]);
    const rows = await prisma.membership.findMany({ where: { studentId: a.id }, orderBy: { requestedAt: "asc" } });
    expect(rows.map((r) => r.state)).toEqual(["ENDED", "DECLINED"]);
    expect(rows.find((r) => r.id === waiting.id)!.note).toBe("Left the college");
    await dev.post(`/api/memberships/${theirs.id}/confirm`).expect(200);
    await dev.post("/api/memberships").send({ studentId: a.id, optionId: music }).expect(422);
  });
});
