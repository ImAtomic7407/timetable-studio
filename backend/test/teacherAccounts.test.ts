import { beforeEach, describe, expect, it } from "vitest";
import { resetDomain, authed, prisma } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { importCsSchool } from "../scripts/import-cs-school.mts";

const app = createApp();

beforeEach(async () => {
  await resetDomain();
  await importCsSchool();
});

type T = { id: string; name: string; pool?: boolean };

describe("timetables take their teachers from the teacher list", () => {
  it("every teacher the import brings has a sign-in, and making a timetable adds nobody", async () => {
    const dev = await authed(app);
    const teachersBefore = await prisma.teacher.count();
    const draft = (await dev.post("/api/timetables").send({ name: "Trial" }).expect(201)).body;
    expect(await prisma.teacher.count()).toBe(teachersBefore);

    const users = (await dev.get("/api/users")).body as { teacherId: string | null }[];
    const withSignIn = new Set(users.map((u) => u.teacherId));
    const people = (draft.config.teachers as T[]).filter((t) => !t.pool);
    const links = await prisma.teacherKey.findMany({ where: { key: { in: people.map((t) => t.id) } } });
    expect(links.length).toBe(people.length);
    expect(links.filter((l) => !withSignIn.has(l.teacherId))).toEqual([]);
  });

  it("refuses a teacher who is not on the list, and takes one picked from it by id", async () => {
    const dev = await authed(app);
    const draft = (await dev.post("/api/timetables").send({ name: "Trial" })).body;
    const teachers = draft.config.teachers as T[];
    const stranger = { ...teachers[0], id: "ms-riya", name: "Ms. Riya", pool: false };
    const refused = await dev.patch(`/api/timetables/${draft.id}/config`).send({ version: draft.version, config: { teachers: [...teachers, stranger] } });
    expect(refused.status).toBe(422);
    expect(refused.body.error.message).toMatch(/Ms\. Riya is not on the list of teachers/);
    expect(await prisma.teacher.count({ where: { name: "Ms. Riya" } })).toBe(0);

    const riya = (await dev.post("/api/teachers").send({ employeeCode: "RIYA", name: "Ms. Riya" }).expect(201)).body as { id: string };
    const picked = await dev.patch(`/api/timetables/${draft.id}/config`)
      .send({ version: draft.version, config: { teachers: [...teachers, { ...stranger, id: riya.id }] } });
    expect(picked.status).toBe(200);
    expect(await prisma.teacherKey.findUnique({ where: { key: riya.id } })).toMatchObject({ teacherId: riya.id });

    // A stand-in for another department is not a person: it needs no row.
    const standIn = { ...teachers[0], id: "pool-music", name: "Music Dept", pool: true };
    await dev.patch(`/api/timetables/${draft.id}/config`)
      .send({ version: picked.body.version, config: { teachers: [...teachers, { ...stranger, id: riya.id }, standIn] } }).expect(200);
  });

  it("a name changed in a timetable reaches that teacher's row and sign-in, and nobody else's", async () => {
    const dev = await authed(app);
    const draft = (await dev.post("/api/timetables").send({ name: "Trial" })).body;
    const teachers = draft.config.teachers as T[];
    const target = teachers.find((t) => !t.pool)!;
    const link = await prisma.teacherKey.findUniqueOrThrow({ where: { key: target.id }, include: { teacher: { include: { account: { include: { user: true } } } } } });
    const username = link.teacher.account!.user.username;
    const othersBefore = await prisma.teacher.findMany({ where: { id: { not: link.teacherId } }, select: { id: true, updatedAt: true } });

    await dev.patch(`/api/timetables/${draft.id}/config`)
      .send({ version: draft.version, config: { teachers: teachers.map((t) => (t.id === target.id ? { ...t, name: "Dr. New Name" } : t)) } }).expect(200);

    const after = await prisma.teacher.findUniqueOrThrow({ where: { id: link.teacherId }, include: { account: { include: { user: true } } } });
    expect(after.name).toBe("Dr. New Name");
    expect(after.account!.user).toMatchObject({ name: "Dr. New Name", username });
    const othersAfter = await prisma.teacher.findMany({ where: { id: { not: link.teacherId } }, select: { id: true, updatedAt: true } });
    expect(othersAfter).toEqual(othersBefore);
  });

  it("points a stand-in's classes at a real teacher on the list", async () => {
    const dev = await authed(app);
    const sanha = (await dev.post("/api/teachers").send({ employeeCode: "SANHA", name: "Ms. Sanha" }).expect(201)).body as { id: string };
    const linked = await dev.put(`/api/teachers/${sanha.id}/keys`).send({ key: "pool-english" }).expect(200);
    expect(linked.body.id).toBe(sanha.id);
    expect(await prisma.teacherKey.findUnique({ where: { key: "pool-english" } })).toMatchObject({ teacherId: sanha.id });
    const list = (await dev.get("/api/teachers").expect(200)).body as { id: string; keys: { key: string }[] }[];
    expect(list.find((t) => t.id === sanha.id)!.keys).toEqual([{ key: "pool-english" }]);
    await dev.put("/api/teachers/nope/keys").send({ key: "pool-english" }).expect(422);
  });

  it("a stand-in becomes a real person only once it is pointed at someone on the list", async () => {
    const dev = await authed(app);
    const draft = (await dev.post("/api/timetables").send({ name: "Trial" })).body;
    const teachers = draft.config.teachers as T[];
    const standIn = teachers.find((t) => t.pool)!;
    const asPerson = teachers.map((t) => (t.id === standIn.id ? { ...t, name: "Ms. Sanha", pool: false } : t));
    const refused = await dev.patch(`/api/timetables/${draft.id}/config`).send({ version: draft.version, config: { teachers: asPerson } });
    expect(refused.status).toBe(422);
    expect(refused.body.error.message).toMatch(/Ms\. Sanha is not on the list of teachers/);

    const sanha = (await dev.post("/api/teachers").send({ employeeCode: "SANHA", name: "Ms. Sanha" }).expect(201)).body as { id: string };
    await dev.put(`/api/teachers/${sanha.id}/keys`).send({ key: standIn.id }).expect(200);
    await dev.patch(`/api/timetables/${draft.id}/config`).send({ version: draft.version, config: { teachers: asPerson } }).expect(200);
    expect(await prisma.teacher.count({ where: { name: "Ms. Sanha" } })).toBe(1);
  });
});
