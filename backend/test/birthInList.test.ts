import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { FIELD_LIMITS } from "@core";
import { resetDomain, authed, prisma } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { account } from "./weekFixture.js";
import { hashPassword } from "../src/auth/password.js";

const app = createApp();

// The migration that puts date of birth in the student list, run on the state the helper leaves (no columns on).
const sql = () => readFileSync(new URL("../prisma/migrations/20261123180000_birth_in_list/migration.sql", import.meta.url), "utf8");
const run = () => prisma.$executeRawUnsafe(sql());
const dob = () => prisma.studentField.findUniqueOrThrow({ where: { builtIn: "dateOfBirth" } });

beforeEach(async () => {
  await resetDomain();
});

describe("date of birth in the student list", () => {
  it("becomes a column of the list", async () => {
    await run();
    expect((await dob()).showInList).toBe(true);
  });
  it("never pushes the list past its column limit", async () => {
    const others = await prisma.studentField.findMany({ where: { builtIn: { not: "dateOfBirth" } }, take: FIELD_LIMITS.listColumns });
    expect(others.length).toBe(FIELD_LIMITS.listColumns);
    await prisma.studentField.updateMany({ where: { id: { in: others.map((f) => f.id) } }, data: { showInList: true } });
    await run();
    expect((await dob()).showInList).toBe(false);
  });
  it("is never sent to a reader without the contacts permission, even as a list column", async () => {
    await run();
    const dev = await authed(app);
    const bca = await prisma.stream.create({ data: { code: "BCA", name: "BCA", durationYears: 3 } });
    const sec = await prisma.section.create({ data: { streamId: bca.id, yearNumber: 1, label: "A" } });
    const field = await dob();
    await dev.post("/api/students").send({ name: "Asha Kumari", sectionId: sec.id, dateOfBirth: "05/03/2008" }).expect(201);

    await prisma.role.create({ data: { key: "reader", name: "Reader", permissions: { create: [{ permissionKey: "students.read" }] } } });
    const u = await account("meena", "reader");
    await prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword("meena12345") } });
    const reader = await authed(app, "meena", "meena12345");

    const seen = JSON.stringify((await reader.get("/api/students").expect(200)).body);
    expect(seen).toContain("Asha Kumari");
    expect(seen).not.toContain("2008-03-05");
    expect(seen).not.toContain(field.id);
    const office = JSON.stringify((await dev.get("/api/students").expect(200)).body);
    expect(office).toContain("2008-03-05");
  });
});
