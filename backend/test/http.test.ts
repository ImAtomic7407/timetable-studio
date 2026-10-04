import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { resetDomain, authed } from "./helpers.js";
import { createApp } from "../src/http/server.js";

const app = createApp();
beforeEach(resetDomain);

describe("HTTP API", () => {
  it("reports health without a token", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });

  it("rejects an unauthenticated request with 401", async () => {
    const res = await request(app).get("/api/streams");
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("unauthorized");
  });

  it("creates and lists a stream over HTTP when authenticated", async () => {
    const dev = await authed(app);
    const created = await dev.post("/api/streams").send({ code: "BCA", name: "BCA" });
    expect(created.status).toBe(201);
    expect(created.body.code).toBe("BCA");

    const list = await dev.get("/api/streams");
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
  });

  it("returns 422 for invalid input", async () => {
    const dev = await authed(app);
    const res = await dev.post("/api/streams").send({ name: "no code" });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("validation_failed");
  });

  it("returns 409 for a duplicate code", async () => {
    const dev = await authed(app);
    await dev.post("/api/streams").send({ code: "DUP", name: "one" });
    const res = await dev.post("/api/streams").send({ code: "DUP", name: "two" });
    expect(res.status).toBe(409);
  });

  it("returns 404 for a missing record", async () => {
    const dev = await authed(app);
    const res = await dev.get("/api/streams/does-not-exist");
    expect(res.status).toBe(404);
  });

  it("serves the seeded catalog to any signed-in user", async () => {
    const dev = await authed(app);
    const res = await dev.get("/api/catalog/period-slots");
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(29);
  });
});
