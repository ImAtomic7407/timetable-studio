import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import request from "supertest";
import { resetDomain, authed, prisma } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { account, publishSmallWeek } from "./weekFixture.js";
import { hashPassword } from "../src/auth/password.js";

const app = createApp();
const store = mkdtempSync(path.join(tmpdir(), "admin-views-test-"));
beforeAll(() => { process.env.MATERIAL_DIR = store; });
afterAll(() => { rmSync(store, { recursive: true, force: true }); delete process.env.MATERIAL_DIR; });
beforeEach(async () => {
  await resetDomain();
  for (const f of readdirSync(store)) rmSync(path.join(store, f));
});

const PDF = Buffer.from("%PDF-1.4 notes");

async function login(name: string, role: string, teacherCode?: string) {
  const u = await account(name, role, teacherCode);
  await prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(`${name}12345`) } });
  return authed(app, name, `${name}12345`);
}

describe("the audit log, a page at a time", () => {
  it("returns a limited page, newest first, and the next page starts after the last row", async () => {
    const dev = await authed(app);
    for (let i = 0; i < 5; i++) await prisma.auditLog.create({ data: { action: "login", detail: { i } } });
    const first = await dev.get("/api/audit?limit=2").expect(200);
    expect(first.body).toHaveLength(2);
    const second = await dev.get(`/api/audit?limit=2&before=${first.body[1].id}`).expect(200);
    expect(second.body).toHaveLength(2);
    const seen = new Set([...first.body, ...second.body].map((r: { id: string }) => r.id));
    expect(seen.size).toBe(4);
    expect(second.body[0].createdAt <= first.body[1].createdAt).toBe(true);
  });

  it("never sends more than 200 rows and names the person who acted", async () => {
    const dev = await authed(app);
    const all = await dev.get("/api/audit?limit=9999").expect(200);
    expect(all.body.length).toBeLessThanOrEqual(200);
    const login = all.body.find((r: { action: string }) => r.action === "login");
    expect(login.actorName).toBeTruthy();
  });
});

describe("study material, as the developer and the registrar see it", () => {
  async function week() {
    await publishSmallWeek();
    const sara = await login("sara", "teacher", "SARA");
    const office = await login("office", "registrar");
    return { sara, office };
  }
  const upload = (t: Awaited<ReturnType<typeof authed>>, params: string) =>
    request(app).post(`/api/materials/mine?${params}`).set("Authorization", `Bearer ${t.token}`).set("Content-Type", "application/octet-stream").send(PDF);

  it("shows every file with who put it there and for which classes", async () => {
    const { sara, office } = await week();
    await upload(sara, "name=pointers.pdf&title=Pointers&classes=bca1a").expect(201);
    const seen = await office.get("/api/material-overview").expect(200);
    expect(seen.body).toHaveLength(1);
    expect(seen.body[0]).toMatchObject({ title: "Pointers", files: [expect.objectContaining({ name: "pointers.pdf" })], classIds: ["bca1a"] });
    expect(seen.body[0].ownerName).toBeTruthy();
    expect(seen.body[0].classNames).toEqual(["BCA 1st sem · A"]);
  });

  it("keeps the history: who uploaded, changed and deleted what, and for which classes", async () => {
    const { sara, office } = await week();
    const made = await upload(sara, "name=pointers.pdf&title=Pointers&classes=bca1a").expect(201);
    await sara.patch(`/api/materials/mine/${made.body.id}`).send({ title: "Pointers v2" }).expect(200);
    await sara.delete(`/api/materials/mine/${made.body.id}`).expect(204);
    const history = await office.get("/api/material-overview/history").expect(200);
    expect(history.body.map((r: { action: string }) => r.action)).toEqual(["material.delete", "material.update", "material.create"]);
    const gone = history.body[0];
    expect(gone.actorName).toBeTruthy();
    expect(gone.detail).toMatchObject({ title: "Pointers v2", fileNames: ["pointers.pdf"], fileCount: 1, classNames: ["BCA 1st sem · A"] });
    expect((await office.get("/api/material-overview").expect(200)).body).toHaveLength(0);
  });

  it("keeps its place while pages are read, even when a file is deleted in between", async () => {
    const { sara, office } = await week();
    const ids: string[] = [];
    for (const n of ["a", "b", "c"]) ids.push((await upload(sara, `name=${n}.pdf&title=${n}&classes=bca1a`).expect(201)).body.id);
    const first = (await office.get("/api/material-overview?limit=1").expect(200)).body;
    expect(first).toHaveLength(1);
    await sara.delete(`/api/materials/mine/${first[0].id}`).expect(204);
    const next = (await office.get(`/api/material-overview?limit=5&before=${encodeURIComponent(first[0].cursor)}`).expect(200)).body;
    expect(next.map((m: { id: string }) => m.id).sort()).toEqual(ids.filter((i) => i !== first[0].id).sort());
  });

  it("is closed to a teacher; the registrar reads the audit log but never the system log", async () => {
    const { sara, office } = await week();
    await sara.get("/api/material-overview").expect(403);
    await sara.get("/api/material-overview/history").expect(403);
    await sara.get("/api/audit").expect(403);
    await office.get("/api/audit").expect(200);
    await office.get("/api/logs").expect(403);
  });
});
