import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { resetDomain, prisma } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { mon, MONDAY } from "./weekFixture.js";
import { college, studentClient, type Client } from "./studentFixture.js";
import { receiveUpload, uploadLimit } from "../src/services/uploads.js";
import { resetPostLimits, checkPostLimit } from "../src/services/noticeBoard.js";

const app = createApp();
const store = mkdtempSync(path.join(tmpdir(), "board-test-"));
beforeAll(() => { process.env.MATERIAL_DIR = store; });
afterAll(() => { rmSync(store, { recursive: true, force: true }); delete process.env.MATERIAL_DIR; });
beforeEach(async () => {
  resetPostLimits();
  uploadLimit.reset();
  await resetDomain();
  for (const f of readdirSync(store)) rmSync(path.join(store, f));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(mon(10, 0));
});
afterEach(() => vi.useRealTimers());

const homework = (t: Client, o: Record<string, unknown>) =>
  t.post("/api/class-board/homework").send({ classId: "bca1a", subjectId: "c", title: "Read chapter 3", dueDate: MONDAY, ...o });

const pdf = (userId: string, name: string) => receiveUpload(userId, name, Buffer.from(`%PDF-1.4 ${name}`));

describe("homework with files", () => {
  it("carries several files in order with captions; the class's students open them, nobody else", async () => {
    const { sara, users, asha, chand } = await college(app);
    const one = await pdf(users.sara.id, "chapter3.pdf");
    const two = await pdf(users.sara.id, "exercises.pdf");
    const hw = (await homework(sara, { files: [{ uploadId: one.id, caption: "Read pages 4–9" }, { uploadId: two.id }] }).expect(201)).body;
    expect(hw.files.map((f: { name: string; caption: string }) => [f.name, f.caption])).toEqual([["chapter3.pdf", "Read pages 4–9"], ["exercises.pdf", ""]]);

    const as = await studentClient(app, asha.id);
    const home = (await as.get("/api/student/home").expect(200)).body;
    expect(home.homework.open[0].files.map((f: { name: string }) => f.name)).toEqual(["chapter3.pdf", "exercises.pdf"]);
    const got = await as.get(`/api/student/homework/${hw.id}/files/${two.id}?inline=1`).expect(200);
    expect(got.headers["content-disposition"]).toMatch(/^inline/);
    expect(got.headers["content-security-policy"]).toBe("sandbox");
    expect(got.headers["cache-control"]).toBe("private, no-store");
    expect(Buffer.from(got.body).toString()).toBe("%PDF-1.4 exercises.pdf");

    // Another class's student, and a file that is on no homework, are "not found".
    const ch = await studentClient(app, chand.id);
    await ch.get(`/api/student/homework/${hw.id}/files/${two.id}`).expect(404);
    const loose = await pdf(users.sara.id, "loose.pdf");
    await as.get(`/api/student/homework/${hw.id}/files/${loose.id}`).expect(404);

    // The teacher opens their own.
    const mine = await sara.get(`/api/class-board/homework/${hw.id}/files/${one.id}`).expect(200);
    expect(mine.headers["content-disposition"]).toMatch(/^attachment/);
  });

  it("another teacher cannot open or reuse my homework's files", async () => {
    const { sara, rohan, users } = await college(app);
    const one = await pdf(users.sara.id, "chapter3.pdf");
    const hw = (await homework(sara, { files: [{ uploadId: one.id }] }).expect(201)).body;
    await rohan.get(`/api/class-board/homework/${hw.id}/files/${one.id}`).expect(404);
    await homework(rohan, { subjectId: "m", files: [{ uploadId: one.id }] }).expect(404);
    await homework(sara, { files: [{ uploadId: one.id }] }).expect(409);
  });

  it("a refused homework takes none of the files", async () => {
    const { sara, users } = await college(app);
    const one = await pdf(users.sara.id, "chapter3.pdf");
    await homework(sara, { dueDate: "2026-09-20", files: [{ uploadId: one.id }] }).expect(422);
    await homework(sara, { subjectId: "m", files: [{ uploadId: one.id }] }).expect(422);
    expect((await prisma.storedFile.findUniqueOrThrow({ where: { id: one.id } })).attachedAt).toBeNull();
    // Still free to go on the next one.
    await homework(sara, { files: [{ uploadId: one.id }] }).expect(201);
  });

  it("homework without files still works", async () => {
    const { sara } = await college(app);
    expect((await homework(sara, {}).expect(201)).body.files).toEqual([]);
  });

  it("an edit adds, reorders and takes off files; a taken-off file is kept 30 days", async () => {
    const { sara, users } = await college(app);
    const one = await pdf(users.sara.id, "a.pdf");
    const two = await pdf(users.sara.id, "b.pdf");
    const hw = (await homework(sara, { files: [{ uploadId: one.id }] }).expect(201)).body;
    let out = (await sara.patch(`/api/class-board/homework/${hw.id}`).send({ files: [{ uploadId: two.id, caption: "new" }, { fileId: one.id }] }).expect(200)).body;
    expect(out.files.map((f: { name: string }) => f.name)).toEqual(["b.pdf", "a.pdf"]);
    out = (await sara.patch(`/api/class-board/homework/${hw.id}`).send({ files: [{ fileId: two.id, caption: "new" }] }).expect(200)).body;
    expect(out.files.map((f: { name: string }) => f.name)).toEqual(["b.pdf"]);
    const gone = await prisma.storedFile.findUniqueOrThrow({ where: { id: one.id } });
    expect(gone.removedAt).not.toBeNull();
    // A change of words alone leaves the files as they are.
    out = (await sara.patch(`/api/class-board/homework/${hw.id}`).send({ title: "Read chapter 4" }).expect(200)).body;
    expect(out.files.map((f: { name: string }) => f.name)).toEqual(["b.pdf"]);
    // Every file may go: homework need not have one.
    out = (await sara.patch(`/api/class-board/homework/${hw.id}`).send({ files: [] }).expect(200)).body;
    expect(out.files).toEqual([]);
  });

  it("deleting homework lets its files go after 30 days, and the history line names files, never captions", async () => {
    const { sara, users } = await college(app);
    const one = await pdf(users.sara.id, "chapter3.pdf");
    const hw = (await homework(sara, { files: [{ uploadId: one.id, caption: "secret caption" }] }).expect(201)).body;
    await sara.delete(`/api/class-board/homework/${hw.id}`).expect(204);
    expect((await prisma.storedFile.findUniqueOrThrow({ where: { id: one.id } })).removedAt).not.toBeNull();
    const lines = await prisma.auditLog.findMany({ where: { action: { startsWith: "homework." } } });
    for (const l of lines) {
      expect(JSON.stringify(l.detail)).not.toContain("secret caption");
      expect(l.detail).toMatchObject({ fileNames: ["chapter3.pdf"], fileCount: 1 });
    }
  });

  it("the post limit still holds, and a refused post takes no files", async () => {
    const { sara, users } = await college(app);
    for (let i = 0; i < 60; i++) checkPostLimit(users.sara.id);
    const one = await pdf(users.sara.id, "chapter3.pdf");
    await homework(sara, { files: [{ uploadId: one.id }] }).expect(429);
    expect(await prisma.homework.count()).toBe(0);
    expect((await prisma.storedFile.findUniqueOrThrow({ where: { id: one.id } })).attachedAt).toBeNull();
  });
});
