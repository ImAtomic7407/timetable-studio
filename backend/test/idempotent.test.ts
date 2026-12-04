import { beforeEach, describe, expect, it } from "vitest";
import express from "express";
import request from "supertest";
import { prisma, resetDomain } from "./helpers.js";
import { account } from "./weekFixture.js";
import { idempotent } from "../src/http/middleware/idempotent.js";

/**
 * A write sent with a key is done once: a success is kept and given back to a resend.
 * A refusal wrote nothing, so it is not kept: once its cause is fixed (the office adds the
 * class, the teacher is marked in) the same key must go through, not get the old refusal back.
 */
let userId = "";
let answers: number[] = [];
let ran = 0;

function app() {
  const a = express();
  a.use(express.json());
  a.use((req, _res, next) => { (req as unknown as { auth: unknown }).auth = { user: { id: userId } }; next(); });
  a.post("/w", idempotent, (_req, res) => {
    ran++;
    const status = answers.shift() ?? 201;
    res.status(status).json({ status, ran });
  });
  return a;
}

beforeEach(async () => {
  await resetDomain();
  await prisma.idempotentReply.deleteMany();
  userId = (await account("sara", "teacher", "SARA")).id;
  answers = [];
  ran = 0;
});

describe("a write sent once", () => {
  it("a refusal is not kept: the same key after the cause is fixed goes through", async () => {
    answers = [422, 201];
    const a = app();
    expect((await request(a).post("/w").set("Idempotency-Key", "k1").send({})).status).toBe(422);
    const second = await request(a).post("/w").set("Idempotency-Key", "k1").send({});
    expect(second.status).toBe(201);
    expect(second.headers["idempotent-replay"]).toBeUndefined();
    expect(ran).toBe(2);
  });

  it("no refusal of any kind (403, 404, 409, 422) is kept", async () => {
    answers = [403, 404, 409, 422];
    const a = app();
    for (const s of [403, 404, 409, 422]) expect((await request(a).post("/w").set("Idempotency-Key", `k${s}`).send({})).status).toBe(s);
    expect(await prisma.idempotentReply.count()).toBe(0);
  });

  it("a success is kept: a resend gets the same answer and does not run again", async () => {
    const a = app();
    const first = await request(a).post("/w").set("Idempotency-Key", "k2").send({});
    const again = await request(a).post("/w").set("Idempotency-Key", "k2").send({});
    expect([again.status, again.body]).toEqual([first.status, first.body]);
    expect(again.headers["idempotent-replay"]).toBe("true");
    expect(ran).toBe(1);
  });
});
