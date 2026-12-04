import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import path from "node:path";
import fs from "node:fs";
import { resetDomain, authed, loginToken, prisma, teacherFields } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { importCsSchool } from "../scripts/import-cs-school.mts";
import { issueQr } from "../src/services/qr.js";

const app = createApp();
const stubSolver = path.resolve(__dirname, "stub-solver.js");
const venvPython = path.resolve(__dirname, "../../solver/.venv/bin/python");

type Cell = { subjectId: string | null; teacherId: string | null; roomId: string | null; locked: boolean; note: string };
type Rule = { id: string; weight: number };
const cell = (subjectId: string, teacherId: string, roomId: string, locked = false): Cell =>
  ({ subjectId, teacherId, roomId, locked, note: "" });
const filled = (cells: Record<string, Cell>) => Object.values(cells).filter((c) => c.subjectId).length;

/**
 * Every period the CS school's batch plan asks for in a week, the college's own
 * eight Saturday blocks included — Foundation & Mentoring and Activity for each
 * of the four first-semester classes.
 */
const PLANNED_PERIODS = 287;

/** Those eight blocks, which every draft is born with. */
const FIXED_BLOCKS = 8;

beforeEach(async () => {
  await resetDomain();
  process.env.SOLVER_COMMAND = `node ${stubSolver}`;
  delete process.env.STUB_SOLVER_MODE;
  delete process.env.SOLVER_TIMEOUT_MS;
});

type Dev = Awaited<ReturnType<typeof authed>>;

async function tokenFor(roleKey: "registrar" | "teacher", username: string) {
  const role = await prisma.role.findUniqueOrThrow({ where: { key: roleKey } });
  const dev = await authed(app);
  const res = await dev.post("/api/users").send({ username, name: username, roleId: role.id, password: `${username}123`, ...(await teacherFields(roleKey, username)) });
  expect(res.status).toBe(201);
  return loginToken(app, username, `${username}123`);
}

const as = (token: string) => ({
  get: (url: string) => request(app).get(url).set("Authorization", `Bearer ${token}`),
  post: (url: string) => request(app).post(url).set("Authorization", `Bearer ${token}`),
  patch: (url: string) => request(app).patch(url).set("Authorization", `Bearer ${token}`),
  put: (url: string) => request(app).put(url).set("Authorization", `Bearer ${token}`),
  delete: (url: string) => request(app).delete(url).set("Authorization", `Bearer ${token}`),
});

/** The imported CS draft, read in full. */
async function csDraft(dev: Dev) {
  await importCsSchool();
  const list = await dev.get("/api/timetables");
  expect(list.status).toBe(200);
  const full = await dev.get(`/api/timetables/${list.body[0].id}`);
  return full.body as { id: string; version: number; cells: Record<string, Cell>; config: { rules: Rule[] } };
}

/**
 * A finalized timetable an empty grid can publish: every class is still owed its
 * periods, so "required classes" is switched off for it.
 */
async function finalizedEmpty(dev: Dev, name: string) {
  const created = await dev.post("/api/timetables").send({ name });
  expect(created.status).toBe(201);
  const rules = (created.body.config.rules as Rule[]).map((r) => (r.id === "required-classes" ? { ...r, weight: 0 } : r));
  const cfg = await dev.patch(`/api/timetables/${created.body.id}/config`).send({ version: created.body.version, config: { rules } });
  expect(cfg.status).toBe(200);
  const fin = await dev.post(`/api/timetables/${created.body.id}/finalize`);
  expect(fin.status).toBe(200);
  return fin.body as { id: string; version: number };
}

describe("reading timetables", () => {
  it("lets the registrar read every timetable and change none it is not listed on", async () => {
    const dev = await authed(app);
    const draft = await csDraft(dev);
    const reg = as(await tokenFor("registrar", "testreg"));

    expect((await reg.get("/api/timetables")).body).toHaveLength(1);
    const read = await reg.get(`/api/timetables/${draft.id}`);
    expect(read.status).toBe(200);
    expect(read.body.access).toMatchObject({ canEdit: false, canChoose: false, editAccess: "LISTED" });
    expect((await dev.get(`/api/timetables/${draft.id}`)).body.access).toMatchObject({ canEdit: true, canChoose: true });

    const writes = [
      reg.patch(`/api/timetables/${draft.id}`).send({ name: "Nope" }),
      reg.patch(`/api/timetables/${draft.id}/cells`).send({ version: draft.version, changes: {} }),
      reg.patch(`/api/timetables/${draft.id}/config`).send({ version: draft.version, config: {} }),
      reg.patch(`/api/timetables/${draft.id}/config`).send({ version: draft.version, config: { rules: draft.config.rules } }),
      reg.post(`/api/timetables/${draft.id}/import-config`).send({ sourceId: draft.id }),
      reg.post(`/api/timetables/${draft.id}/finalize`),
      reg.post(`/api/timetables/${draft.id}/reopen`),
      reg.post(`/api/timetables/${draft.id}/publish`),
      reg.post(`/api/timetables/${draft.id}/generate`).send({ timeLimitSeconds: 10 }),
      reg.post(`/api/timetables/${draft.id}/variations`).send({ scope: { days: ["Mon"] } }),
      reg.delete(`/api/timetables/${draft.id}`),
      reg.put(`/api/timetables/${draft.id}/access`).send({ editAccess: "OPEN", editorIds: [] }),
    ];
    for (const res of await Promise.all(writes)) expect(res.status).toBe(403);
    const after = await prisma.timetable.findUniqueOrThrow({ where: { id: draft.id } });
    expect(after.version).toBe(draft.version);
    expect(after.name).not.toBe("Nope");
  });

  it("lets the registrar make and copy drafts of its own but never change rule weights", async () => {
    const dev = await authed(app);
    const draft = await csDraft(dev);
    const reg = as(await tokenFor("registrar", "testreg"));

    // A copy brings the setup and the whole week, and only its maker may change it.
    const copy = await reg.post("/api/timetables").send({ name: "Registrar's try", fromId: draft.id });
    expect(copy.status).toBe(201);
    expect(filled(copy.body.cells)).toBe(filled(draft.cells));
    expect(copy.body.access).toMatchObject({ canEdit: true, canChoose: false, editors: [{ name: "testreg" }] });
    const own = await reg.get(`/api/timetables/${copy.body.id}`);
    expect(own.body.access).toMatchObject({ canEdit: true, editAccess: "LISTED", editors: [{ name: "testreg" }] });
    expect((await reg.patch(`/api/timetables/${copy.body.id}`).send({ name: "Mine" })).status).toBe(200);
    expect((await reg.patch(`/api/timetables/${copy.body.id}/config`).send({ version: own.body.version, config: { rules: [] } })).status).toBe(403);

    // The developer changes a weight on its own draft; the registrar bringing that setup in keeps its own weights.
    const heavier = draft.config.rules.map((r) => (r.id === "required-classes" ? { ...r, weight: 37 } : r));
    expect((await dev.patch(`/api/timetables/${draft.id}/config`).send({ version: draft.version, config: { rules: heavier } })).status).toBe(200);
    expect((await reg.post(`/api/timetables/${copy.body.id}/import-config`).send({ sourceId: draft.id })).status).toBe(200);
    const kept = (await prisma.timetable.findUniqueOrThrow({ where: { id: copy.body.id } })).config as unknown as { rules: Rule[] };
    expect(kept.rules.find((r) => r.id === "required-classes")?.weight).not.toBe(37);
    expect(kept.rules).toEqual(draft.config.rules);
  });

  it("lets only the developer list who may change a draft", async () => {
    const dev = await authed(app);
    const draft = await csDraft(dev);
    const reg = as(await tokenFor("registrar", "testreg"));
    const regId = (await prisma.user.findUniqueOrThrow({ where: { username: "testreg" } })).id;

    expect((await dev.put(`/api/timetables/${draft.id}/access`).send({ editAccess: "LISTED", editorIds: ["nobody"] })).status).toBe(422);
    const listed = await dev.put(`/api/timetables/${draft.id}/access`).send({ editAccess: "LISTED", editorIds: [regId] });
    expect(listed.status).toBe(200);
    expect(listed.body.editors).toEqual([{ id: regId, name: "testreg" }]);
    expect((await reg.patch(`/api/timetables/${draft.id}`).send({ name: "Listed now" })).status).toBe(200);

    // Taken off the list, the registrar is refused again.
    expect((await dev.put(`/api/timetables/${draft.id}/access`).send({ editAccess: "LISTED", editorIds: [] })).status).toBe(200);
    expect((await reg.patch(`/api/timetables/${draft.id}`).send({ name: "Again" })).status).toBe(403);
  });

  it("shows a teacher only what is published", async () => {
    const dev = await authed(app);
    const draft = await csDraft(dev);
    const teacher = as(await tokenFor("teacher", "testteacher"));

    expect((await teacher.get("/api/timetables")).body).toHaveLength(0);
    expect((await teacher.get(`/api/timetables/${draft.id}`)).status).toBe(403);
    const none = await teacher.get("/api/timetables/published");
    expect(none.status).toBe(404);
    expect(none.body.error.code).toBe("none_published");

    const live = await finalizedEmpty(dev, "Live");
    expect((await dev.post(`/api/timetables/${live.id}/publish`)).status).toBe(200);
    expect((await teacher.get("/api/timetables")).body).toHaveLength(1);
    const published = await teacher.get("/api/timetables/published");
    expect(published.status).toBe(200);
    expect(published.body.id).toBe(live.id);
  });
});

describe("editing the grid", () => {
  it("saves only the slots sent, refuses a stale version and protects a locked slot", async () => {
    const dev = await authed(app);
    const draft = await csDraft(dev);
    const url = `/api/timetables/${draft.id}/cells`;

    const saved = await dev.patch(url).send({
      version: draft.version,
      changes: { "BCA-1-A|Monday|1": cell("PSTC", "dr-mohan", "R-401", true) },
    });
    expect(saved.status).toBe(200);
    expect(saved.body.version).toBe(draft.version + 1);

    const stale = await dev.patch(url).send({
      version: draft.version,
      changes: { "BCA-1-A|Monday|2": cell("OS", "dr-ravi", "R-401") },
    });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe("version_conflict");

    const overLocked = await dev.patch(url).send({
      version: saved.body.version,
      changes: { "BCA-1-A|Monday|1": cell("OS", "dr-ravi", "R-401", true) },
    });
    expect(overLocked.status).toBe(200);

    const after = (await dev.get(`/api/timetables/${draft.id}`)).body;
    // The draft was born with the college's Saturday blocks, so the hand edit
    // is the only thing that changed.
    expect(after.cells["BCA-1-A|Monday|1"]).toEqual(cell("PSTC", "dr-mohan", "R-401", true));
    expect(Object.keys(after.cells)).toHaveLength(FIXED_BLOCKS + 1);
  });

  it("refuses to touch a period the college fixed for the whole year", async () => {
    const dev = await authed(app);
    const draft = await csDraft(dev);
    const res = await dev.patch(`/api/timetables/${draft.id}/cells`).send({
      version: draft.version,
      changes: { "BCA-1-A|Saturday|3": cell("OS", "dr-ravi", "R-401") },
    });
    expect(res.status).toBe(422);
    expect(res.body.error.message).toMatch(/fixed by the college/);
  });

  it("starts every draft with Foundation & Mentoring and Activity in place", async () => {
    const dev = await authed(app);
    const draft = await csDraft(dev);
    const body = (await dev.get(`/api/timetables/${draft.id}`)).body;
    expect(body.cells["BCA-1-A|Saturday|3"]).toMatchObject({ subjectId: "FM", locked: true });
    expect(body.cells["BCA-1-D|Saturday|4"]).toMatchObject({
      subjectId: "ACT", teacherId: null, roomId: "HALL-1", locked: true,
    });
  });

  it("rejects a period that is not part of the class's day", async () => {
    const dev = await authed(app);
    const draft = await csDraft(dev);
    const res = await dev.patch(`/api/timetables/${draft.id}/cells`).send({
      version: draft.version,
      changes: { "BCA-1-A|Monday|6": cell("PSTC", "dr-mohan", "R-401") },
    });
    expect(res.status).toBe(422);
    expect(res.body.error.message).toMatch(/not part of/);
  });
});

describe("new drafts", () => {
  it("start from the college's saved rule book, unless they copy another timetable", async () => {
    const dev = await authed(app);
    const source = await csDraft(dev);
    const saved = await dev.put("/api/rules/no_double_free").send({ weight: 90, notes: "Parents complained" });
    expect(saved.status).toBe(200);

    const fresh = await dev.post("/api/timetables").send({ name: "Fresh" });
    const rule = (fresh.body.config.rules as (Rule & { note?: string })[]).find((r) => r.id === "no-double-free");
    expect(rule).toMatchObject({ weight: 90, note: "Parents complained" });
    const untouched = (fresh.body.config.rules as Rule[]).find((r) => r.id === "teacher-clash");
    expect(untouched?.weight).toBe(100);

    const copied = await dev.post("/api/timetables").send({ name: "Copy", fromId: source.id });
    expect((copied.body.config.rules as Rule[]).find((r) => r.id === "no-double-free")?.weight)
      .toBe(source.config.rules.find((r) => r.id === "no-double-free")?.weight);
  });
});

describe("stages", () => {
  it("allows each step forward and back only from the right stage", async () => {
    const dev = await authed(app);
    const draft = await csDraft(dev);
    const t = `/api/timetables/${draft.id}`;
    const cellsIn = async (version: number) => dev.patch(`${t}/cells`).send({
      version, changes: { "BCA-1-A|Monday|1": cell("PSTC", "dr-mohan", "R-401") },
    });

    // draft
    expect((await dev.post(`${t}/reopen`)).status).toBe(409);
    expect((await dev.post(`${t}/publish`)).status).toBe(409);
    const fin = await dev.post(`${t}/finalize`);
    expect(fin.status).toBe(200);
    expect(fin.body.status).toBe("finalized");

    // finalized: the grid still takes corrections, the setup does not
    expect((await dev.post(`${t}/finalize`)).status).toBe(409);
    expect((await dev.patch(`${t}/config`).send({ version: fin.body.version, config: { rules: [] } })).status).toBe(409);
    const corrected = await cellsIn(fin.body.version);
    expect(corrected.status).toBe(200);
    expect((await dev.post(`/api/timetables/${draft.id}/generate`).send({ timeLimitSeconds: 10 })).status).toBe(409);

    const reopened = await dev.post(`${t}/reopen`);
    expect(reopened.status).toBe(200);
    expect(reopened.body.status).toBe("draft");
  });

  it("seals a published timetable and archives it when the next one goes live", async () => {
    const dev = await authed(app);
    await importCsSchool();
    const first = await finalizedEmpty(dev, "First");
    const pub = await dev.post(`/api/timetables/${first.id}/publish`);
    expect(pub.status).toBe(200);
    const t = `/api/timetables/${first.id}`;

    expect((await dev.patch(`${t}/cells`).send({ version: pub.body.version, changes: {} })).status).toBe(409);
    expect((await dev.patch(`${t}/config`).send({ version: pub.body.version, config: {} })).status).toBe(409);
    expect((await dev.post(`${t}/finalize`)).status).toBe(409);
    expect((await dev.post(`${t}/reopen`)).status).toBe(409);
    expect((await dev.delete(t)).status).toBe(409);

    const second = await finalizedEmpty(dev, "Second");
    expect((await dev.post(`/api/timetables/${second.id}/publish`)).status).toBe(200);
    const archived = await dev.get(t);
    expect(archived.body.status).toBe("archived");
    expect((await dev.patch(t).send({ name: "Renamed" })).status).toBe(409);
    expect((await dev.delete(t)).status).toBe(204);
  });

  it("refuses to publish while a rule set to 100 is broken", async () => {
    const dev = await authed(app);
    const draft = await csDraft(dev);
    const clash = await dev.patch(`/api/timetables/${draft.id}/cells`).send({
      version: draft.version,
      changes: {
        "BCA-1-A|Monday|1": cell("PSTC", "dr-mohan", "R-401"),
        "BCA-2-A|Monday|1": cell("PY", "dr-mohan", "R-405"),
      },
    });
    expect(clash.status).toBe(200);
    expect((await dev.post(`/api/timetables/${draft.id}/finalize`)).status).toBe(200);

    const res = await dev.post(`/api/timetables/${draft.id}/publish`);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("validation_failed");
    expect(res.body.error.details.violations.some((v: Rule & { ruleId: string }) => v.ruleId === "teacher-clash")).toBe(true);
    expect((await dev.get(`/api/timetables/${draft.id}`)).body.status).toBe("finalized");
  });

  it("leaves exactly one timetable published when two are published at once", async () => {
    const dev = await authed(app);
    await importCsSchool();
    const a = await finalizedEmpty(dev, "A");
    const b = await finalizedEmpty(dev, "B");
    const results = await Promise.all([
      dev.post(`/api/timetables/${a.id}/publish`),
      dev.post(`/api/timetables/${b.id}/publish`),
    ]);
    for (const r of results) expect([200, 409]).toContain(r.status);
    expect(results.some((r) => r.status === 200)).toBe(true);
    expect(await prisma.timetable.count({ where: { stage: "PUBLISHED" } })).toBe(1);
  });
});

describe("generating", () => {
  it("fills every unlocked slot, keeps locked ones and records the run", async () => {
    const dev = await authed(app);
    const draft = await csDraft(dev);
    const locked = cell("OS", "dr-ravi", "R-401", true);
    const lock = await dev.patch(`/api/timetables/${draft.id}/cells`).send({
      version: draft.version, changes: { "BCA-1-A|Monday|1": locked },
    });
    expect(lock.status).toBe(200);

    const res = await dev.post(`/api/timetables/${draft.id}/generate`).send({ timeLimitSeconds: 10 });
    expect(res.status).toBe(200);
    expect(res.body.run.status).toBe("SUCCEEDED");
    const t = res.body.timetable;
    expect(t.cells["BCA-1-A|Monday|1"]).toEqual(locked);
    expect(filled(t.cells)).toBe(PLANNED_PERIODS);
    expect(t.version).toBe(lock.body.version + 1);
    expect(t.lastGeneration.outcome).toBe("FEASIBLE");
    expect(await prisma.generationRun.count({ where: { timetableId: draft.id, status: "SUCCEEDED" } })).toBe(1);
  });

  it("leaves the grid untouched when no week can be found", async () => {
    const dev = await authed(app);
    const draft = await csDraft(dev);
    await dev.patch(`/api/timetables/${draft.id}/cells`).send({
      version: draft.version, changes: { "BCA-1-A|Monday|1": cell("PSTC", "dr-mohan", "R-401") },
    });
    const before = (await dev.get(`/api/timetables/${draft.id}`)).body;

    process.env.STUB_SOLVER_MODE = "infeasible";
    const res = await dev.post(`/api/timetables/${draft.id}/generate`).send({ timeLimitSeconds: 10 });
    expect(res.status).toBe(200);
    expect(res.body.run.status).toBe("FAILED");
    expect(res.body.timetable.cells).toEqual(before.cells);
    expect(res.body.timetable.version).toBe(before.version);
    expect(res.body.timetable.lastGeneration.outcome).toBe("INFEASIBLE");
  });

  it("stops a solver that never answers and marks the run failed", async () => {
    const dev = await authed(app);
    const draft = await csDraft(dev);
    process.env.STUB_SOLVER_MODE = "hang";
    process.env.SOLVER_TIMEOUT_MS = "800";
    const res = await dev.post(`/api/timetables/${draft.id}/generate`).send({ timeLimitSeconds: 10 });
    expect(res.status).toBe(200);
    expect(res.body.run.status).toBe("FAILED");
    // A failed run changes nothing, so the college's own blocks are all that stand.
    expect(filled(res.body.timetable.cells)).toBe(FIXED_BLOCKS);
    const run = await prisma.generationRun.findFirstOrThrow({ where: { timetableId: draft.id } });
    expect(run.error).toMatch(/timed out/);
  });

  it("refuses a second generate while one is running", async () => {
    const dev = await authed(app);
    const draft = await csDraft(dev);
    await prisma.generationRun.create({ data: { timetableId: draft.id, status: "RUNNING", input: {} } });
    const res = await dev.post(`/api/timetables/${draft.id}/generate`).send({ timeLimitSeconds: 10 });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("generation_running");
  });

  it("clears a run left marked running by a stopped server", async () => {
    const dev = await authed(app);
    const draft = await csDraft(dev);
    const stale = await prisma.generationRun.create({
      data: { timetableId: draft.id, status: "RUNNING", input: {}, startedAt: new Date(Date.now() - 60 * 60 * 1000) },
    });
    const res = await dev.post(`/api/timetables/${draft.id}/generate`).send({});
    expect(res.status).toBe(200);
    expect((await prisma.generationRun.findUniqueOrThrow({ where: { id: stale.id } })).status).toBe("FAILED");
  });

  it.skipIf(!fs.existsSync(venvPython))("builds a full CS week with the real solver and breaks no rule set to 100", async () => {
    process.env.SOLVER_COMMAND = `${venvPython} -m solver.v2`;
    const dev = await authed(app);
    const draft = await csDraft(dev);
    const res = await dev.post(`/api/timetables/${draft.id}/generate`).send({ timeLimitSeconds: 30 });
    expect(res.status).toBe(200);
    const t = res.body.timetable;
    expect(t.lastGeneration.outcome).toMatch(/OPTIMAL|FEASIBLE/);
    expect(t.lastGeneration.hardRulesBroken).toBe(0);
    expect(filled(t.cells)).toBe(PLANNED_PERIODS);
  }, 60_000);
});

describe("trying a different arrangement", () => {
  it("refuses plainly when nothing was chosen", async () => {
    const dev = await authed(app);
    const draft = await csDraft(dev);
    const res = await dev.post(`/api/timetables/${draft.id}/variations`).send({ scope: {} });
    expect(res.status).toBe(422);
    expect(res.body.error.message).toMatch(/Nothing in this timetable can move/);
  });

  it.skipIf(!fs.existsSync(venvPython))(
    "changes only the class that was chosen, and clears the period that was asked about",
    async () => {
      process.env.SOLVER_COMMAND = `${venvPython} -m solver.v2`;
      const dev = await authed(app);
      const draft = await csDraft(dev);
      expect((await dev.post(`/api/timetables/${draft.id}/generate`).send({ timeLimitSeconds: 30 })).status).toBe(200);

      const res = await dev.post(`/api/timetables/${draft.id}/variations`).send({
        scope: { sectionIds: ["BCA-2-C"] },
        keepClear: [{ sectionId: "BCA-2-C", day: "Monday", period: 1 }],
        count: 1,
        timeLimitSeconds: 15,
      });
      expect(res.status).toBe(200);
      expect(res.body.refusal).toBeNull();

      const option = res.body.options[0];
      expect(option.hardRulesBroken).toBe(0);
      // Nothing outside the chosen class is even offered as a change.
      expect(Object.keys(option.changes).every((k: string) => k.startsWith("BCA-2-C|"))).toBe(true);
      expect(option.changes["BCA-2-C|Monday|1"].subjectId).toBeNull();
      // A variation is a small move, not a fresh week.
      expect(option.changedCount).toBeLessThan(12);
    },
    120_000
  );
});

describe("cs:import", () => {
  it("can run twice without duplicating anything or touching existing sign-ins", async () => {
    await importCsSchool();
    const mohan = await prisma.user.findUniqueOrThrow({ where: { username: "mohan" } });
    const card = await issueQr(mohan.id);
    await prisma.user.update({ where: { id: mohan.id }, data: { passwordHash: "chosen-by-mohan" } });
    const counts = async () => [await prisma.teacher.count(), await prisma.user.count(), await prisma.timetable.count()];
    const before = await counts();

    await importCsSchool();

    expect(await counts()).toEqual(before);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: mohan.id } })).passwordHash).toBe("chosen-by-mohan");
    const live = await prisma.qrCredential.findMany({ where: { userId: mohan.id, revokedAt: null } });
    expect(live.map((c) => c.id)).toEqual([card.credentialId]);
  });
});
