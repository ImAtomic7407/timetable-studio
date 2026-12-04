import { beforeEach, describe, expect, it } from "vitest";
import { resetDomain, authed, prisma } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { importCsSchool } from "../scripts/import-cs-school.mts";
import { syncTeacherAccounts } from "../src/services/teacherAccounts.js";
import { loadCollegeConfig, loadCsSchoolConfig, fixedCells } from "@core";

const app = createApp();

beforeEach(async () => {
  await resetDomain();
});

describe("a whole-college draft", () => {
  it("is only made when asked for; the default stays the CS school", async () => {
    await importCsSchool();
    const dev = await authed(app);
    const plain = await dev.post("/api/timetables").send({ name: "Plain" });
    expect(plain.status).toBe(201);
    expect(plain.body.config.sections).toHaveLength(loadCsSchoolConfig().sections.length);
    expect(plain.body.config.streams.map((s: { name: string }) => s.name)).toEqual(["BCA"]);

    const wide = await dev.post("/api/timetables").send({ name: "Whole college", wholeCollege: true });
    expect(wide.status).toBe(201);
    const college = loadCollegeConfig();
    expect(wide.body.config.streams.map((s: { name: string }) => s.name)).toEqual(["BCA", "B.Com", "BSc"]);
    expect(wide.body.config.sections).toHaveLength(college.sections.length);
    expect(wide.body.config.batchSubjects).toHaveLength(college.batchSubjects.length);
  });

  it("is born with every first-year class's Saturday blocks", async () => {
    await importCsSchool();
    const dev = await authed(app);
    const wide = await dev.post("/api/timetables").send({ name: "Whole college", wholeCollege: true });
    const expected = Object.keys(fixedCells(loadCollegeConfig())).length;
    expect(expected).toBe(2 * college1stYearSections());
    const filled = Object.values(wide.body.cells as Record<string, { subjectId: string | null }>).filter((c) => c.subjectId).length;
    expect(filled).toBe(expected);
  });

  it("adds nobody to the teacher list: the other streams' teachers wait until they are put on it", async () => {
    await importCsSchool();
    const teachers = await prisma.teacher.count();
    const users = await prisma.teacherAccount.count();
    expect(users).toBe(teachers);
    const dev = await authed(app);
    await dev.post("/api/timetables").send({ name: "Whole college", wholeCollege: true }).expect(201);
    expect(loadCollegeConfig().teachers.filter((t) => !t.pool && /@demo\./.test(t.email))).toHaveLength(24);
    expect(await prisma.teacher.count()).toBe(teachers);
    // Sign-ins go only to teachers on the list; running it again adds nothing.
    expect(await syncTeacherAccounts()).toEqual([]);
    expect(await prisma.teacherAccount.count()).toBe(users);
  });
});

function college1stYearSections() {
  return loadCollegeConfig().sections.filter((s) => s.year === 1).length;
}
