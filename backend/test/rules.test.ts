import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { resetDomain, authed, loginToken, prisma } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import * as svc from "../src/services/rules.js";

const app = createApp();
beforeEach(resetDomain);

/** A signed-in account with no `rules.manage` — the seeded registrar role. */
async function registrar() {
  const role = await prisma.role.findUnique({ where: { key: "registrar" } });
  if (!role) throw new Error("registrar role missing from the seed");
  const dev = await authed(app);
  const created = await dev.post("/api/users").send({
    username: "reg", name: "Registrar", roleId: role.id, password: "reg12345",
  });
  if (created.status !== 201) throw new Error(`could not create registrar: ${created.status}`);
  const token = await loginToken(app, "reg", "reg12345");
  return { token };
}

describe("rule book service", () => {
  it("lists every catalog rule, unset until one is written", async () => {
    const book = await svc.listRuleBook();
    expect(book.length).toBe(35);
    const clash = book.find((r) => r.key === "teacher_clash");
    expect(clash).toBeDefined();
    expect(clash?.weight).toBeNull();
    expect(clash?.isHard).toBeNull();
    expect(clash?.notes).toBeNull();
  });

  it("derives isHard from the weight, not from the caller", async () => {
    const wall = await svc.setRuleBookEntry("teacher_clash", { weight: 100 });
    expect(wall.isHard).toBe(true);
    const soft = await svc.setRuleBookEntry("teacher_clash", { weight: 99 });
    expect(soft.isHard).toBe(false);
  });

  it("treats weight 0 as a stored setting, not as absent", async () => {
    const off = await svc.setRuleBookEntry("no_double_free", { weight: 0 });
    expect(off.weight).toBe(0);
    expect(off.isHard).toBe(false);
    const book = await svc.listRuleBook();
    expect(book.find((r) => r.key === "no_double_free")?.weight).toBe(0);
  });

  it("keeps one GLOBAL row per rule however many times it is saved", async () => {
    await svc.setRuleBookEntry("free_period_fairness", { weight: 60 });
    await svc.setRuleBookEntry("free_period_fairness", { weight: 20, notes: "eased off" });
    const rows = await prisma.constraintConfig.findMany({ where: { scope: "GLOBAL" } });
    expect(rows).toHaveLength(1);
    const entry = await svc.getRuleBookEntry("free_period_fairness");
    expect(entry.weight).toBe(20);
    expect(entry.notes).toBe("eased off");
  });

  it("round-trips notes and numeric params", async () => {
    await svc.setRuleBookEntry("teacher_load_fairness", {
      weight: 65, notes: "Dr Rao carries the PG load", params: { spread: 5 },
    });
    const entry = await svc.getRuleBookEntry("teacher_load_fairness");
    expect(entry.notes).toBe("Dr Rao carries the PG load");
    expect(entry.params).toEqual({ spread: 5 });
  });

  it("404s on a key that is not in the catalog", async () => {
    await expect(svc.getRuleBookEntry("not_a_rule")).rejects.toThrow(/not found/);
  });
});

describe("rule book over HTTP", () => {
  it("refuses an unauthenticated read", async () => {
    const res = await request(app).get("/api/rules");
    expect(res.status).toBe(401);
  });

  it("lets any signed-in account read the book", async () => {
    const { token } = await registrar();
    const res = await request(app).get("/api/rules").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(35);
  });

  it("refuses a write from an account without rules.manage", async () => {
    const { token } = await registrar();
    const res = await request(app)
      .put("/api/rules/teacher_clash")
      .set("Authorization", `Bearer ${token}`)
      .send({ weight: 10 });
    expect(res.status).toBe(403);
  });

  it("saves and reads back a weight, note and params", async () => {
    const dev = await authed(app);
    const put = await dev.put("/api/rules/teacher_daily_cap").send({
      weight: 90, notes: "four is the cap the HOD agreed", params: { max: 4 },
    });
    expect(put.status).toBe(200);
    expect(put.body).toMatchObject({ weight: 90, isHard: false, notes: "four is the cap the HOD agreed" });

    const get = await dev.get("/api/rules/teacher_daily_cap");
    expect(get.body.params).toEqual({ max: 4 });
  });

  it("rejects a weight outside 0-100, and a non-numeric param", async () => {
    const dev = await authed(app);
    expect((await dev.put("/api/rules/teacher_clash").send({ weight: 101 })).status).toBe(422);
    expect((await dev.put("/api/rules/teacher_clash").send({ weight: -1 })).status).toBe(422);
    expect((await dev.put("/api/rules/teacher_clash").send({ weight: 50.5 })).status).toBe(422);
    expect((await dev.put("/api/rules/teacher_clash").send({ weight: 50, params: { max: "four" } })).status).toBe(422);
  });

  it("404s on an unknown key", async () => {
    const dev = await authed(app);
    expect((await dev.put("/api/rules/not_a_rule").send({ weight: 50 })).status).toBe(404);
  });
});
