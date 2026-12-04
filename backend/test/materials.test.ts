import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import request from "supertest";
import { resetDomain, authed, prisma } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { account, publishSmallWeek } from "./weekFixture.js";
import { hashPassword } from "../src/auth/password.js";
import { MAX_FILE_BYTES } from "../src/services/materials.js";
import { uploadLimit } from "../src/services/uploads.js";

const app = createApp();
const store = mkdtempSync(path.join(tmpdir(), "materials-test-"));
beforeAll(() => { process.env.MATERIAL_DIR = store; });
afterAll(() => { rmSync(store, { recursive: true, force: true }); delete process.env.MATERIAL_DIR; });
beforeEach(async () => {
  await resetDomain();
  uploadLimit.reset();
  for (const f of readdirSync(store)) rmSync(path.join(store, f));
});

const PDF = Buffer.from("%PDF-1.4 notes about pointers");
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("JFIF board")]);
const WORDS = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.from("word-bytes")]);
const q = (o: Record<string, string>) => new URLSearchParams(o).toString();
type Client = Awaited<ReturnType<typeof authed>>;

/** Sara teaches BCA 1 A; Rohan teaches BCA 1 A and BCA 2 A. Both have accounts. */
async function week() {
  const tt = await publishSmallWeek();
  const config = tt.config as any;
  config.sections.push({ id: "bca2a", name: "BCA 3rd sem · A", program: "bca", year: 2, section: "A" });
  const cells = tt.cells as any;
  cells["bca2a|Wednesday|1"] = { subjectId: "m", teacherId: "mr-rohan", roomId: "r1", locked: false, note: "" };
  await prisma.timetable.update({ where: { id: tt.id }, data: { config, cells } });
  for (const [name, code] of [["sara", "SARA"], ["rohan", "ROHAN"]]) {
    const u = await account(name, "teacher", code);
    await prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(`${name}12345`) } });
  }
  return { sara: await authed(app, "sara", "sara12345"), rohan: await authed(app, "rohan", "rohan12345") };
}

/** Step 1: one file sent, waiting. */
const send = async (t: Client, name: string, data: Buffer = PDF): Promise<string> =>
  (await request(app).post(`/api/uploads?${q({ name })}`).set("Authorization", `Bearer ${t.token}`).set("Content-Type", "application/octet-stream").send(data).expect(201)).body.id;

/** Step 2: the material, taking the waiting files. */
const share = (t: Client, body: Record<string, unknown>) => t.post("/api/materials/mine").send(body);

/** The old way, still taken: one file as the body, the rest in the query. */
const legacy = (t: Client, params: Record<string, string>, data: Buffer = PDF) =>
  request(app).post(`/api/materials/mine?${q(params)}`).set("Authorization", `Bearer ${t.token}`).set("Content-Type", "application/octet-stream").send(data);

const bytesOf = (r: request.Test) => r.buffer(true).parse((res, done) => {
  const parts: Buffer[] = [];
  res.on("data", (c: Buffer) => parts.push(c));
  res.on("end", () => done(null, Buffer.concat(parts)));
});

describe("which classes a teacher can pick", () => {
  it("lists only the classes they teach, with the subjects", async () => {
    const { sara, rohan } = await week();
    const mine = await sara.get("/api/materials/classes").expect(200);
    expect(mine.body).toEqual([{ id: "bca1a", name: "BCA 1st sem · A", year: 1, stream: "BCA", subjects: ["Programming in C"] }]);
    const his = await rohan.get("/api/materials/classes").expect(200);
    expect(his.body.map((c: { id: string }) => c.id)).toEqual(["bca1a", "bca2a"]);
  });

  it("refuses an account that is not a teacher, and one with nothing published", async () => {
    await week();
    const office = await account("office", "registrar");
    await prisma.user.update({ where: { id: office.id }, data: { passwordHash: await hashPassword("office12345") } });
    const o = await authed(app, "office", "office12345");
    await o.get("/api/materials/classes").expect(403);
    await prisma.timetable.deleteMany();
    const s = await authed(app, "sara", "sara12345");
    await s.get("/api/materials/classes").expect(403);
  });
});

describe("sharing files", () => {
  it("puts several files on one piece of material, in order, each with its caption", async () => {
    const { sara } = await week();
    const a = await send(sara, "pointers.pdf");
    const b = await send(sara, "board.jpg", JPEG);
    const c = await send(sara, "exercises.docx", WORDS);
    const made = await share(sara, {
      title: "Pointers, week 1", note: "Read before Friday", classIds: ["bca1a"],
      files: [{ uploadId: b, caption: "The board" }, { uploadId: a, caption: "  Notes  " }, { uploadId: c }],
    }).expect(201);
    expect(made.body).toEqual({
      id: expect.any(String), title: "Pointers, week 1", note: "Read before Friday", classIds: ["bca1a"], classNameOf: { bca1a: "BCA 1st sem · A" },
      createdAt: expect.any(String), updatedAt: expect.any(String),
      files: [
        { id: b, name: "board.jpg", kind: "jpg", mimeType: "image/jpeg", sizeBytes: JPEG.length, caption: "The board", hasPreview: false },
        { id: a, name: "pointers.pdf", kind: "pdf", mimeType: "application/pdf", sizeBytes: PDF.length, caption: "Notes", hasPreview: false },
        { id: c, name: "exercises.docx", kind: "docx", mimeType: expect.stringContaining("wordprocessingml"), sizeBytes: WORDS.length, caption: "", hasPreview: false },
      ],
    });
    const list = await sara.get("/api/materials/mine").expect(200);
    expect(list.body.map((m: { id: string }) => m.id)).toEqual([made.body.id]);
    const file = await bytesOf(sara.get(`/api/materials/mine/${made.body.id}/files/${a}`)).expect(200);
    expect(file.headers["content-disposition"]).toBe("attachment; filename*=UTF-8''pointers.pdf");
    expect(file.headers["x-content-type-options"]).toBe("nosniff");
    expect(file.headers["content-security-policy"]).toBe("sandbox");
    expect(Buffer.from(file.body).equals(PDF)).toBe(true);
    const shown = await sara.get(`/api/materials/mine/${made.body.id}/files/${a}?inline=1`).expect(200);
    expect(shown.headers["content-disposition"]).toMatch(/^inline/);
    // A Word file never opens in the page.
    const word = await sara.get(`/api/materials/mine/${made.body.id}/files/${c}?inline=1`).expect(200);
    expect(word.headers["content-disposition"]).toMatch(/^attachment/);
    // The first file is still at the old address.
    const first = await bytesOf(sara.get(`/api/materials/mine/${made.body.id}/file`)).expect(200);
    expect(Buffer.from(first.body).equals(JPEG)).toBe(true);
  });

  it("needs at least one file, and uses the first file's name when no name is given", async () => {
    const { sara } = await week();
    await share(sara, { classIds: ["bca1a"], files: [] }).expect(422);
    await share(sara, { classIds: ["bca1a"] }).expect(422);
    const a = await send(sara, "unit-2.pdf");
    const made = await share(sara, { classIds: ["bca1a"], files: [{ uploadId: a }] }).expect(201);
    expect(made.body.title).toBe("unit-2");
  });

  it("only lets a teacher pick classes they teach, and a refused share takes none of the files", async () => {
    const { sara, rohan } = await week();
    const a = await send(sara, "a.pdf");
    await share(sara, { classIds: ["bca2a"], files: [{ uploadId: a }] }).expect(422);
    await share(sara, { classIds: ["bca1a", "bca2a"], files: [{ uploadId: a }] }).expect(422);
    await share(sara, { classIds: [], files: [{ uploadId: a }] }).expect(422);
    expect((await prisma.storedFile.findUniqueOrThrow({ where: { id: a } })).attachedAt).toBeNull();
    const r = await send(rohan, "r.pdf");
    await share(rohan, { classIds: ["bca1a", "bca2a"], files: [{ uploadId: r }] }).expect(201);
  });

  it("never takes another teacher's file, or one already shared", async () => {
    const { sara, rohan } = await week();
    const his = await send(rohan, "his.pdf");
    await share(sara, { classIds: ["bca1a"], files: [{ uploadId: his }] }).expect(404);
    const mine = await send(sara, "mine.pdf");
    await share(sara, { classIds: ["bca1a"], files: [{ uploadId: mine }] }).expect(201);
    await share(sara, { classIds: ["bca1a"], files: [{ uploadId: mine }] }).expect(409);
    expect(await prisma.material.count()).toBe(1);
  });

  it("a share sent again with the same key (the phone kept it while away) is made once", async () => {
    const { sara } = await week();
    const a = await send(sara, "a.pdf");
    const body = { title: "Pointers", classIds: ["bca1a"], files: [{ uploadId: a }] };
    const first = await share(sara, body).set("Idempotency-Key", "post-1").expect(201);
    const again = await share(sara, body).set("Idempotency-Key", "post-1").expect(201);
    expect(again.headers["idempotent-replay"]).toBe("true");
    expect(again.body.id).toBe(first.body.id);
    expect(await prisma.material.count()).toBe(1);
  });

  it("keeps file names and counts in the history, never captions", async () => {
    const { sara } = await week();
    const a = await send(sara, "a.pdf");
    const b = await send(sara, "b.jpg", JPEG);
    const made = (await share(sara, { title: "T", classIds: ["bca1a"], files: [{ uploadId: a, caption: "private words" }, { uploadId: b }] }).expect(201)).body;
    const line = await prisma.auditLog.findFirstOrThrow({ where: { action: "material.create", targetId: made.id } });
    expect(line.detail).toMatchObject({ title: "T", fileNames: ["a.pdf", "b.jpg"], fileCount: 2, classIds: ["bca1a"] });
    expect(JSON.stringify(line.detail)).not.toContain("private words");
  });
});

describe("the old one-file upload", () => {
  it("still makes a piece of material with one file", async () => {
    const { sara } = await week();
    const made = await legacy(sara, { name: "../../etc/Notes final.PDF", title: "Notes", note: "n", classes: "bca1a" }).expect(201);
    expect(made.body).toMatchObject({ title: "Notes", note: "n", classIds: ["bca1a"], files: [expect.objectContaining({ name: "Notes final.PDF", caption: "" })] });
    expect(readdirSync(store).every((f) => !f.includes(".."))).toBe(true);
    expect(readdirSync(store)).toHaveLength(1);
  });

  it("a resend with the same key is stored once", async () => {
    const { sara, rohan } = await week();
    const params = { name: "pointers.pdf", title: "Pointers", note: "", classes: "bca1a" };
    const first = await legacy(sara, params).set("Idempotency-Key", "outbox-key-1").expect(201);
    const again = await legacy(sara, params).set("Idempotency-Key", "outbox-key-1").expect(201);
    expect(again.body.id).toBe(first.body.id);
    expect(readdirSync(store)).toHaveLength(1);
    // Another teacher sending the same key gets their own upload, never Sara's answer.
    const his = await legacy(rohan, params).set("Idempotency-Key", "outbox-key-1").expect(201);
    expect(his.body.id).not.toBe(first.body.id);
  });

  it("refuses what it refused before and leaves no file behind", async () => {
    const { sara } = await week();
    await legacy(sara, { name: "a.pdf", classes: "bca2a" }).expect(422);
    await legacy(sara, { name: "a.pdf", classes: "" }).expect(422);
    await legacy(sara, { name: "page.html", classes: "bca1a" }, Buffer.from("<script>")).expect(422);
    await legacy(sara, { name: "image.svg", classes: "bca1a" }, Buffer.from("<svg/>")).expect(422);
    await legacy(sara, { name: "noext", classes: "bca1a" }).expect(422);
    await legacy(sara, { name: "a.pdf", classes: "bca1a" }, Buffer.alloc(0)).expect(422);
    await legacy(sara, { name: "a.pdf", classes: "bca1a" }, Buffer.alloc(MAX_FILE_BYTES + 1)).expect(413);
    expect(readdirSync(store)).toHaveLength(0);
    expect(await prisma.storedFile.count()).toBe(0);
  });
});

describe("changing it later", () => {
  it("renames it and changes who sees it, keeping the files", async () => {
    const { rohan } = await week();
    const { body: m } = await legacy(rohan, { name: "a.pdf", title: "Old", classes: "bca1a" }).expect(201);
    const done = await rohan.patch(`/api/materials/mine/${m.id}`).send({ title: "  New name ", note: "hi", classIds: ["bca2a", "bca1a"] }).expect(200);
    expect(done.body).toMatchObject({ title: "New name", note: "hi", classIds: ["bca1a", "bca2a"], files: m.files });
    await rohan.patch(`/api/materials/mine/${m.id}`).send({ classIds: ["bca2a"] }).expect(200);
    const empty = await rohan.patch(`/api/materials/mine/${m.id}`).send({ title: "   " }).expect(422);
    expect(empty.body.error.message).toBe("The title cannot be empty");
    const long = await rohan.patch(`/api/materials/mine/${m.id}`).send({ title: "x".repeat(150) }).expect(422);
    expect(long.body.error.message).toMatch(/^The title is too long/);
    await rohan.patch(`/api/materials/mine/${m.id}`).send({ classIds: [] }).expect(422);
    expect((await rohan.get("/api/materials/mine").expect(200)).body[0].classIds).toEqual(["bca2a"]);
  });

  it("lets a class stay that the teacher no longer teaches, but not be added", async () => {
    const { rohan } = await week();
    const { body: m } = await legacy(rohan, { name: "a.pdf", classes: "bca1a,bca2a" }).expect(201);
    const tt = await prisma.timetable.findFirstOrThrow();
    const cells = { ...(tt.cells as any) };
    delete cells["bca2a|Wednesday|1"];
    await prisma.timetable.update({ where: { id: tt.id }, data: { cells } });
    const kept = await rohan.patch(`/api/materials/mine/${m.id}`).send({ title: "Still fine", classIds: ["bca1a", "bca2a"] }).expect(200);
    // The class no longer taught is still named, so the teacher never sees a bare id.
    expect(kept.body.classNameOf).toEqual({ bca1a: "BCA 1st sem · A", bca2a: "BCA 3rd sem · A" });
    expect((await rohan.get("/api/materials/mine").expect(200)).body[0].classNameOf.bca2a).toBe("BCA 3rd sem · A");
    const { body: m2 } = await legacy(rohan, { name: "b.pdf", classes: "bca1a" }).expect(201);
    await rohan.patch(`/api/materials/mine/${m2.id}`).send({ classIds: ["bca1a", "bca2a"] }).expect(422);
  });

  it("reorders, recaptions, adds and takes off files; a file taken off is kept a while", async () => {
    const { sara } = await week();
    const a = await send(sara, "a.pdf");
    const b = await send(sara, "b.pdf");
    const { body: m } = await share(sara, { classIds: ["bca1a"], files: [{ uploadId: a }, { uploadId: b }] }).expect(201);
    const c = await send(sara, "c.jpg", JPEG);
    const done = await sara.patch(`/api/materials/mine/${m.id}`).send({ files: [{ uploadId: c, caption: "new" }, { fileId: b, caption: "second" }] }).expect(200);
    expect(done.body.files.map((f: any) => [f.id, f.caption])).toEqual([[c, "new"], [b, "second"]]);
    const gone = await prisma.storedFile.findUniqueOrThrow({ where: { id: a } });
    expect(gone.removedAt).not.toBeNull();
    expect(existsSync(path.join(store, gone.storedName))).toBe(true);
    await sara.get(`/api/materials/mine/${m.id}/files/${a}`).expect(404);
    // Never down to no files; never a file that isn't on it.
    await sara.patch(`/api/materials/mine/${m.id}`).send({ files: [] }).expect(422);
    await sara.patch(`/api/materials/mine/${m.id}`).send({ files: [{ fileId: a }] }).expect(404);
    expect((await sara.get("/api/materials/mine").expect(200)).body[0].files.map((f: any) => f.id)).toEqual([c, b]);
  });

  it("two changes at once: one list wins whole, never a mixture", async () => {
    const { sara } = await week();
    const a = await send(sara, "a.pdf");
    const { body: m } = await share(sara, { classIds: ["bca1a"], files: [{ uploadId: a }] }).expect(201);
    const x = await send(sara, "x.pdf");
    const y = await send(sara, "y.docx", WORDS);
    const [rx, ry] = await Promise.all([
      sara.patch(`/api/materials/mine/${m.id}`).send({ files: [{ uploadId: x }] }),
      sara.patch(`/api/materials/mine/${m.id}`).send({ files: [{ uploadId: y }] }),
    ]);
    expect([rx.status, ry.status]).toEqual([200, 200]);
    const now = (await sara.get("/api/materials/mine").expect(200)).body[0].files.map((f: any) => f.id);
    expect([[x], [y]]).toContainEqual(now);
    const loose = await prisma.storedFile.findMany({ where: { id: { not: now[0] } } });
    expect(loose.every((f) => f.removedAt !== null)).toBe(true);
  });

  it("deleting it takes the files off, kept a while, not deleted at once", async () => {
    const { sara } = await week();
    const { body: m } = await legacy(sara, { name: "a.pdf", classes: "bca1a" }).expect(201);
    await sara.delete(`/api/materials/mine/${m.id}`).expect(204);
    expect(await prisma.material.count()).toBe(0);
    expect(await prisma.materialAudience.count()).toBe(0);
    expect((await prisma.storedFile.findUniqueOrThrow({ where: { id: m.files[0].id } })).removedAt).not.toBeNull();
    expect(readdirSync(store)).toHaveLength(1);
    await sara.get(`/api/materials/mine/${m.id}/file`).expect(404);
    const line = await prisma.auditLog.findFirstOrThrow({ where: { action: "material.delete" } });
    expect(line.detail).toMatchObject({ fileNames: ["a.pdf"], fileCount: 1 });
  });

  it("says so when the stored file has gone missing", async () => {
    const { sara } = await week();
    const { body: m } = await legacy(sara, { name: "a.pdf", classes: "bca1a" }).expect(201);
    for (const f of readdirSync(store)) rmSync(path.join(store, f));
    const r = await sara.get(`/api/materials/mine/${m.id}/files/${m.files[0].id}`).expect(409);
    expect(r.body.error.message).toMatch(/Upload it again/);
  });

  it("opens a picture's small copy, and says not found when there is none", async () => {
    const { sara } = await week();
    const pic = await send(sara, "board.jpg", JPEG);
    await request(app).put(`/api/uploads/${pic}/preview`).set("Authorization", `Bearer ${sara.token}`).set("Content-Type", "image/jpeg").send(JPEG).expect(204);
    const pdf = await send(sara, "a.pdf");
    const { body: m } = await share(sara, { classIds: ["bca1a"], files: [{ uploadId: pic }, { uploadId: pdf }] }).expect(201);
    expect(m.files.map((f: any) => f.hasPreview)).toEqual([true, false]);
    const small = await bytesOf(sara.get(`/api/materials/mine/${m.id}/files/${pic}?preview=1`)).expect(200);
    expect(small.headers["content-type"]).toBe("image/jpeg");
    expect(Buffer.from(small.body).equals(JPEG)).toBe(true);
    await sara.get(`/api/materials/mine/${m.id}/files/${pdf}?preview=1`).expect(404);
  });

  it("no longer takes a replacement file at the old address", async () => {
    const { sara } = await week();
    const { body: m } = await legacy(sara, { name: "v1.pdf", classes: "bca1a" }).expect(201);
    await request(app).put(`/api/materials/mine/${m.id}/file?name=v2.pdf`).set("Authorization", `Bearer ${sara.token}`).set("Content-Type", "application/pdf").send(PDF).expect(404);
  });
});

describe("whose material it is", () => {
  it("keeps one teacher's material from another teacher", async () => {
    const { sara, rohan } = await week();
    const { body: m } = await legacy(sara, { name: "a.pdf", classes: "bca1a" }).expect(201);
    const fileId = m.files[0].id;
    expect((await rohan.get("/api/materials/mine").expect(200)).body).toEqual([]);
    await rohan.get(`/api/materials/mine/${m.id}/file`).expect(404);
    await rohan.get(`/api/materials/mine/${m.id}/files/${fileId}`).expect(404);
    await rohan.patch(`/api/materials/mine/${m.id}`).send({ title: "mine now" }).expect(404);
    await rohan.delete(`/api/materials/mine/${m.id}`).expect(404);
    // His own material can't open her file by naming it.
    const { body: his } = await legacy(rohan, { name: "b.pdf", classes: "bca1a" }).expect(201);
    await rohan.get(`/api/materials/mine/${his.id}/files/${fileId}`).expect(404);
    await rohan.patch(`/api/materials/mine/${his.id}`).send({ files: [{ fileId }] }).expect(404);
    await rohan.patch(`/api/materials/mine/${his.id}`).send({ files: [{ uploadId: fileId }] }).expect(404);
    expect(readdirSync(store)).toHaveLength(2);
  });

  it("needs a signed-in account that holds the permission", async () => {
    await week();
    await request(app).get("/api/materials/mine").expect(401);
    const office = await account("office", "registrar");
    await prisma.user.update({ where: { id: office.id }, data: { passwordHash: await hashPassword("office12345") } });
    await (await authed(app, "office", "office12345")).get("/api/materials/mine").expect(403);
  });

  it("goes with the account when it is removed", async () => {
    const { sara } = await week();
    await legacy(sara, { name: "a.pdf", classes: "bca1a" }).expect(201);
    await prisma.user.deleteMany({ where: { username: "sara" } });
    expect(await prisma.material.count()).toBe(0);
  });

  it("is a permission the teacher role holds by default", async () => {
    const role = await prisma.role.findUniqueOrThrow({ where: { key: "teacher" }, include: { permissions: true } });
    expect(role.permissions.map((p) => p.permissionKey)).toContain("material.manage");
  });
});
