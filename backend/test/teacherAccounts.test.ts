import { beforeEach, describe, expect, it } from "vitest";
import { resetDomain, authed, prisma } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { importCsSchool } from "../scripts/import-cs-school.mts";

const app = createApp();

beforeEach(async () => {
  await resetDomain();
  await importCsSchool();
});

describe("every timetable teacher has a login", () => {
  it("a stand-in renamed to a real teacher gets a teacher account under the new name", async () => {
    const dev = await authed(app);
    const draft = (await dev.post("/api/timetables").send({ name: "Trial" })).body;
    const teachers = draft.config.teachers.map((t: { id: string; name: string }) =>
      t.id === "pool-english" ? { ...t, name: "Ms. Saanvi" } : t);

    const res = await dev.patch(`/api/timetables/${draft.id}/config`).send({ version: draft.version, config: { teachers } });
    expect(res.status).toBe(200);

    const users = (await dev.get("/api/users")).body as { username: string; name: string; role: { key: string }; teacherCode: string | null }[];
    const saanvi = users.find((u) => u.name === "Ms. Saanvi");
    expect(saanvi).toMatchObject({ username: "saanvi", role: { key: "teacher" }, teacherCode: "POOL-ENGLISH" });

    // Every teacher in the timetable is on Users.
    const codes = new Set(users.map((u) => u.teacherCode));
    const missing = (draft.config.teachers as { id: string }[])
      .map((t) => t.id.replace(/^(dr|mr|mrs|ms|fr|sr|prof)-/, "").toUpperCase())
      .filter((code) => !codes.has(code));
    expect(missing).toEqual([]);
  });

  it("a teacher added in a timetable gets an account, and a rename after she has signed in keeps the username", async () => {
    const dev = await authed(app);
    const draft = (await dev.post("/api/timetables").send({ name: "Trial" })).body;
    const added = { ...draft.config.teachers[0], id: "ms-riya", name: "Ms. Riya" };
    const first = await dev.patch(`/api/timetables/${draft.id}/config`)
      .send({ version: draft.version, config: { teachers: [...draft.config.teachers, added] } });
    expect(first.status).toBe(200);
    // She has signed in, so the login she knows must not move under her.
    await prisma.user.update({ where: { username: "riya" }, data: { lastLoginAt: new Date() } });

    const renamed = await dev.patch(`/api/timetables/${draft.id}/config`)
      .send({ version: first.body.version, config: { teachers: [...draft.config.teachers, { ...added, name: "Ms. Riya Sinha" }] } });
    expect(renamed.status).toBe(200);

    const user = await prisma.user.findUniqueOrThrow({ where: { username: "riya" }, include: { teacher: true } });
    expect(user.name).toBe("Ms. Riya Sinha");
    expect(user.teacher?.name).toBe("Ms. Riya Sinha");
    expect(await prisma.user.count({ where: { teacher: { employeeCode: "RIYA" } } })).toBe(1);
  });
});
