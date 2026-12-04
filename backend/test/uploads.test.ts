import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import request from "supertest";
import { authed, prisma, resetDomain } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { account } from "./weekFixture.js";
import { hashPassword } from "../src/auth/password.js";
import { college, studentClient } from "./studentFixture.js";
import { MAX_FILE_BYTES, MAX_PREVIEW_BYTES, fileKey } from "@core";
import {
  dropUpload, linkFiles, openStored, receiveUpload, setPreview, sweepFiles, uploadLimit, type FileRef,
} from "../src/services/uploads.js";

const app = createApp();
const store = mkdtempSync(path.join(tmpdir(), "uploads-test-"));
beforeAll(() => { process.env.MATERIAL_DIR = store; });
afterAll(() => { rmSync(store, { recursive: true, force: true }); delete process.env.MATERIAL_DIR; });
beforeEach(async () => {
  await resetDomain();
  uploadLimit.reset();
  for (const f of readdirSync(store)) rmSync(path.join(store, f));
});

const PDF = Buffer.from("%PDF-1.4 unit three");
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("JFIF board photo")]);
const EXE = Buffer.concat([Buffer.from("MZ"), Buffer.from([0x90, 0]), Buffer.from("program")]);
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

type Client = Awaited<ReturnType<typeof authed>>;
const send = (c: Client, name: string, data: Buffer = PDF) =>
  request(app).post(`/api/uploads?name=${encodeURIComponent(name)}`).set("Authorization", `Bearer ${c.token}`).set("Content-Type", "application/octet-stream").send(data);
const putPreview = (c: Client, id: string, data: Buffer) =>
  request(app).put(`/api/uploads/${id}/preview`).set("Authorization", `Bearer ${c.token}`).set("Content-Type", "image/jpeg").send(data);

async function teacher(name: string) {
  const u = await account(name, "teacher", name.toUpperCase());
  await prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(`${name}12345`) } });
  return { id: u.id, c: await authed(app, name, `${name}12345`) };
}

/** An account whose role holds only `keys`. */
async function staffWith(name: string, keys: string[]) {
  const role = await prisma.role.create({ data: { key: `only-${name}`, name: `Only ${name}`, description: "", isSystem: false } });
  if (keys.length) await prisma.rolePermission.createMany({ data: keys.map((permissionKey) => ({ roleId: role.id, permissionKey })) });
  const u = await account(name, role.key);
  await prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(`${name}12345`) } });
  return { id: u.id, c: await authed(app, name, `${name}12345`) };
}

const link = (userId: string, refs: FileRef[], current: { fileId: string }[] = []) =>
  prisma.$transaction((tx) => linkFiles(tx, userId, refs, current));

describe("sending a file", () => {
  it("keeps a teacher's file, checked and owned, not yet on any post", async () => {
    const { id, c } = await teacher("sara");
    const r = await send(c, "C:\\Users\\sara\\Unit 3.pdf").expect(201);
    expect(r.body).toEqual({ id: expect.any(String), name: "Unit 3.pdf", kind: "pdf", mimeType: "application/pdf", sizeBytes: PDF.length, hasPreview: false });
    const row = await prisma.storedFile.findUniqueOrThrow({ where: { id: r.body.id } });
    expect(row).toMatchObject({ ownerUserId: id, attachedAt: null, removedAt: null, sha256: createHash("sha256").update(PDF).digest("hex") });
    expect(readdirSync(store)).toEqual([row.storedName]);
  });

  it("opens for anyone who may post homework or material, and no one else", async () => {
    const hw = await staffWith("hw", ["homework.post"]);
    await send(hw.c, "a.pdf").expect(201);
    const mat = await staffWith("mat", ["material.manage"]);
    await send(mat.c, "a.pdf").expect(201);
    const none = await staffWith("none", ["students.read"]);
    await send(none.c, "a.pdf").expect(403);
    await request(app).post("/api/uploads?name=a.pdf").send(PDF).expect(401);
  });

  it("refuses a student's sign-in", async () => {
    const { asha } = await college(app);
    const s = await studentClient(app, asha.id);
    await request(app).post("/api/uploads?name=a.pdf").set("Authorization", `Bearer ${s.token}`).set("Content-Type", "application/octet-stream").send(PDF).expect(403);
    expect(await prisma.storedFile.count()).toBe(0);
  });

  it("refuses a file that is not what its name says, a kind not allowed, and one too big", async () => {
    const { c } = await teacher("sara");
    expect((await send(c, "notes.pdf", EXE).expect(422)).body.error.message).toBe("This file is not really a PDF");
    expect((await send(c, "page.html", Buffer.from("<script>")).expect(422)).body.error.message).toMatch(/not allowed/);
    expect((await send(c, "IMG_1.heic", Buffer.from("....")).expect(422)).body.error.message).toBe("Save the photo as JPG first");
    await send(c, "a.pdf", Buffer.alloc(0)).expect(422);
    await send(c, "a.pdf", Buffer.concat([PDF, Buffer.alloc(MAX_FILE_BYTES)])).expect(413);
    await send(c, "", PDF).expect(422);
    expect(await prisma.storedFile.count()).toBe(0);
    expect(readdirSync(store)).toEqual([]);
  });

  it("allows 60 files an hour", async () => {
    const { id, c } = await teacher("sara");
    for (let i = 0; i < 60; i++) await receiveUpload(id, `${i}.pdf`, PDF);
    expect((await send(c, "61.pdf").expect(429)).body.error.message).toMatch(/Too many files this hour/);
  });

  it("stops at 500 MB waiting to be posted", async () => {
    const { id, c } = await teacher("sara");
    await prisma.storedFile.create({
      data: { ownerUserId: id, fileName: "big.zip", mimeType: "application/zip", kind: "zip", sizeBytes: 500 * 1024 * 1024 - 5, storedName: "seeded-big", sha256: "" },
    });
    expect((await send(c, "a.pdf").expect(429)).body.error.message).toMatch(/waiting/);
    // Files already on a post don't count.
    await prisma.storedFile.updateMany({ data: { attachedAt: new Date() } });
    await send(c, "a.pdf").expect(201);
  });

  it("a resent upload with the same key keeps one file", async () => {
    const { c } = await teacher("sara");
    const a = await send(c, "a.pdf").set("Idempotency-Key", "post1-f0").expect(201);
    const b = await send(c, "a.pdf").set("Idempotency-Key", "post1-f0").expect(201);
    expect(b.body.id).toBe(a.body.id);
    expect(await prisma.storedFile.count()).toBe(1);
  });

  it("takes the keys the app makes for a post's files (a colon in them was refused, so nothing could be posted)", async () => {
    const { c } = await teacher("sara");
    const base = "Ab3_-xY9Ab3_-xY9Ab3_-x"; // 22 letters, like the app's newItemId()
    await send(c, "a.pdf").set("Idempotency-Key", fileKey(base, 0)).expect(201);
    await send(c, "b.pdf").set("Idempotency-Key", fileKey(base, 9)).expect(201);
    const bad = await send(c, "c.pdf").set("Idempotency-Key", `${base}:f0`).expect(422);
    expect(bad.body.code ?? bad.body.error?.code ?? JSON.stringify(bad.body)).toContain("bad_idempotency_key");
  });
});

describe("a picture's small copy", () => {
  it("is kept for a picture the teacher sent", async () => {
    const { c } = await teacher("sara");
    const up = (await send(c, "board.jpg", JPEG).expect(201)).body;
    await putPreview(c, up.id, JPEG).expect(204);
    const row = await prisma.storedFile.findUniqueOrThrow({ where: { id: up.id } });
    expect(row.previewName).toBe(`${up.id}.preview.jpg`);
    expect((await openStored(up.id, { preview: true })).data.equals(JPEG)).toBe(true);
  });

  it("refuses one that is not a JPG, too big, for a PDF, or on someone else's file", async () => {
    const { c } = await teacher("sara");
    const rohan = await teacher("rohan");
    const pic = (await send(c, "board.jpg", JPEG).expect(201)).body;
    const pdf = (await send(c, "a.pdf").expect(201)).body;
    await putPreview(c, pic.id, Buffer.from("\x89PNG\r\n\x1a\n....")).expect(422);
    await putPreview(c, pic.id, Buffer.concat([JPEG, Buffer.alloc(MAX_PREVIEW_BYTES)])).expect(422);
    await putPreview(c, pdf.id, JPEG).expect(422);
    await putPreview(rohan.c, pic.id, JPEG).expect(404);
    expect((await prisma.storedFile.findUniqueOrThrow({ where: { id: pic.id } })).previewName).toBeNull();
  });

  it("cannot be swapped once the picture is on a post (students would see another picture)", async () => {
    const { c, id } = await teacher("sara");
    const pic = (await send(c, "board.jpg", JPEG).expect(201)).body;
    await link(id, [{ uploadId: pic.id }]);
    await putPreview(c, pic.id, JPEG).expect(404);
    expect((await prisma.storedFile.findUniqueOrThrow({ where: { id: pic.id } })).previewName).toBeNull();
  });
});

describe("taking back a file before posting", () => {
  it("removes the teacher's own waiting file, never another's or one on a post", async () => {
    const sara = await teacher("sara");
    const rohan = await teacher("rohan");
    const a = (await send(sara.c, "a.pdf").expect(201)).body;
    const b = (await send(sara.c, "b.pdf").expect(201)).body;
    await rohan.c.delete(`/api/uploads/${a.id}`).expect(404);
    await sara.c.delete(`/api/uploads/${a.id}`).expect(204);
    expect(await prisma.storedFile.findUnique({ where: { id: a.id } })).toBeNull();
    await link(sara.id, [{ uploadId: b.id }]);
    await sara.c.delete(`/api/uploads/${b.id}`).expect(409);
    expect(readdirSync(store)).toHaveLength(1);
    await expect(dropUpload(rohan.id, b.id)).rejects.toThrow();
  });
});

describe("putting files on a post", () => {
  it("claims the teacher's waiting files in the order given, with captions", async () => {
    const { id } = await teacher("sara");
    const a = await receiveUpload(id, "a.pdf", PDF);
    const b = await receiveUpload(id, "b.jpg", JPEG);
    const out = await link(id, [{ uploadId: b.id, caption: "  The board  " }, { uploadId: a.id }]);
    expect(out).toEqual([{ fileId: b.id, caption: "The board", position: 0 }, { fileId: a.id, caption: "", position: 1 }]);
    expect((await prisma.storedFile.findMany({ where: { attachedAt: null } })).length).toBe(0);
  });

  it("refuses another person's file, a file already on a post, one listed twice, too many, a long caption", async () => {
    const sara = await teacher("sara");
    const rohan = await teacher("rohan");
    const his = await receiveUpload(rohan.id, "his.pdf", PDF);
    const mine = await receiveUpload(sara.id, "mine.pdf", PDF);
    await expect(link(sara.id, [{ uploadId: his.id }])).rejects.toMatchObject({ status: 404, message: "File not found" });
    await expect(link(sara.id, [{ uploadId: mine.id }, { uploadId: mine.id }])).rejects.toMatchObject({ status: 422 });
    await expect(link(sara.id, Array.from({ length: 11 }, () => ({ uploadId: mine.id })))).rejects.toMatchObject({ status: 422, message: "Only 10 files per post" });
    await expect(link(sara.id, [{ uploadId: mine.id, caption: "x".repeat(201) }])).rejects.toMatchObject({ status: 422 });
    await expect(link(sara.id, [{}])).rejects.toMatchObject({ status: 422 });
    await expect(link(sara.id, [{ uploadId: mine.id, fileId: mine.id }])).rejects.toMatchObject({ status: 422 });
    // A file id that is not already on this post.
    await expect(link(sara.id, [{ fileId: mine.id }])).rejects.toMatchObject({ status: 404 });
    await link(sara.id, [{ uploadId: mine.id }]);
    await expect(link(sara.id, [{ uploadId: mine.id }])).rejects.toMatchObject({ status: 409 });
    // Nothing was half-claimed by the refused tries.
    expect((await prisma.storedFile.findUniqueOrThrow({ where: { id: his.id } })).attachedAt).toBeNull();
  });

  it("a refused list claims nothing, even the good files before the bad one", async () => {
    const sara = await teacher("sara");
    const rohan = await teacher("rohan");
    const good = await receiveUpload(sara.id, "good.pdf", PDF);
    const his = await receiveUpload(rohan.id, "his.pdf", PDF);
    await expect(link(sara.id, [{ uploadId: good.id }, { uploadId: his.id }])).rejects.toMatchObject({ status: 404 });
    expect((await prisma.storedFile.findUniqueOrThrow({ where: { id: good.id } })).attachedAt).toBeNull();
  });

  it("lets only one of two posts at once take the same file", async () => {
    const { id } = await teacher("sara");
    const up = await receiveUpload(id, "a.pdf", PDF);
    const results = await Promise.allSettled([link(id, [{ uploadId: up.id }]), link(id, [{ uploadId: up.id }])]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
  });

  it("keeps files already on the post, and lets go of those taken off", async () => {
    const { id } = await teacher("sara");
    const a = await receiveUpload(id, "a.pdf", PDF);
    const b = await receiveUpload(id, "b.pdf", PDF);
    const c = await receiveUpload(id, "c.pdf", PDF);
    await link(id, [{ uploadId: a.id }, { uploadId: b.id }]);
    const out = await link(id, [{ fileId: b.id, caption: "kept" }, { uploadId: c.id }], [{ fileId: a.id }, { fileId: b.id }]);
    expect(out.map((f) => f.fileId)).toEqual([b.id, c.id]);
    const rows = await prisma.storedFile.findMany({ orderBy: { fileName: "asc" } });
    expect(rows.map((r) => [r.fileName, r.removedAt !== null])).toEqual([["a.pdf", true], ["b.pdf", false], ["c.pdf", false]]);
    // Taken off, the bytes are still there (kept 30 days).
    expect(readdirSync(store)).toHaveLength(3);
  });

  it("renames a file on the post or a new one, keeping its type", async () => {
    const { id } = await teacher("sara");
    const a = await receiveUpload(id, "scan 001.pdf", PDF);
    const b = await receiveUpload(id, "IMG_2231.jpg", JPEG);
    await link(id, [{ uploadId: a.id, name: "  Unit 3 notes.pdf " }]);
    await link(id, [{ fileId: a.id, name: "Unit 3, final.pdf" }, { uploadId: b.id, name: "Board.jpg" }], [{ fileId: a.id }]);
    const name = async (fid: string) => (await prisma.storedFile.findUniqueOrThrow({ where: { id: fid } })).fileName;
    expect(await name(a.id)).toBe("Unit 3, final.pdf");
    expect(await name(b.id)).toBe("Board.jpg");
  });

  it("refuses a rename that changes the file's type or leaves no name, and changes nothing", async () => {
    const { id } = await teacher("sara");
    const a = await receiveUpload(id, "notes.pdf", PDF);
    const b = await receiveUpload(id, "two.pdf", PDF);
    await link(id, [{ uploadId: a.id }]);
    await expect(link(id, [{ fileId: a.id, name: "notes.html" }], [{ fileId: a.id }])).rejects.toMatchObject({ status: 422 });
    await expect(link(id, [{ fileId: a.id, name: "notes.exe" }], [{ fileId: a.id }])).rejects.toMatchObject({ status: 422 });
    await expect(link(id, [{ fileId: a.id, name: "   " }], [{ fileId: a.id }])).rejects.toMatchObject({ status: 422 });
    // A good rename in the same list as a bad one is not kept either.
    await expect(link(id, [{ fileId: a.id, name: "ok.pdf" }, { uploadId: b.id, name: "two.jpg" }], [{ fileId: a.id }])).rejects.toMatchObject({ status: 422 });
    expect((await prisma.storedFile.findUniqueOrThrow({ where: { id: a.id } })).fileName).toBe("notes.pdf");
  });

  it("cannot rename another person's file or one on another post", async () => {
    const sara = await teacher("sara");
    const rohan = await teacher("rohan");
    const his = await receiveUpload(rohan.id, "his.pdf", PDF);
    await link(rohan.id, [{ uploadId: his.id }]);
    await expect(link(sara.id, [{ fileId: his.id, name: "mine now.pdf" }])).rejects.toMatchObject({ status: 404 });
    expect((await prisma.storedFile.findUniqueOrThrow({ where: { id: his.id } })).fileName).toBe("his.pdf");
  });
});

describe("the sweep", () => {
  async function stored(ownerUserId: string, data: { createdAt: Date; attachedAt?: Date | null; removedAt?: Date | null }) {
    const f = await receiveUpload(ownerUserId, "x.pdf", PDF);
    await prisma.storedFile.update({ where: { id: f.id }, data });
    writeFileSync(path.join(store, `${f.id}.preview.jpg`), JPEG);
    await prisma.storedFile.update({ where: { id: f.id }, data: { previewName: `${f.id}.preview.jpg` } });
    return f.id;
  }
  /** A material holding the file, so it counts as "on a post". */
  async function onPost(ownerUserId: string, fileId: string) {
    const m = await prisma.material.create({ data: { ownerUserId, title: "T" } });
    await prisma.materialFile.create({ data: { materialId: m.id, fileId, position: 0 } });
  }
  const exists = (id: string) => existsSync(path.join(store, id));

  it("lets go of what nobody posted after a day, and what was taken off after 30 days, never a file on a post", async () => {
    const { id } = await teacher("sara");
    const now = new Date("2026-11-25T12:00:00Z");
    const ago = (ms: number) => new Date(now.getTime() - ms);
    const stale = await stored(id, { createdAt: ago(25 * HOUR) });
    const fresh = await stored(id, { createdAt: ago(23 * HOUR) });
    const oldRemoved = await stored(id, { createdAt: ago(40 * DAY), attachedAt: ago(40 * DAY), removedAt: ago(31 * DAY) });
    const recentRemoved = await stored(id, { createdAt: ago(40 * DAY), attachedAt: ago(40 * DAY), removedAt: ago(29 * DAY) });
    const linkedButMarked = await stored(id, { createdAt: ago(40 * DAY), attachedAt: ago(40 * DAY), removedAt: ago(31 * DAY) });
    await onPost(id, linkedButMarked);
    const postGone = await stored(id, { createdAt: ago(2 * DAY), attachedAt: ago(2 * DAY) });

    const r = await sweepFiles(now);
    expect(r).toEqual({ deleted: 2, released: 1 });
    expect(exists(stale)).toBe(false);
    expect(exists(`${stale}.preview.jpg`)).toBe(false);
    expect(exists(oldRemoved)).toBe(false);
    for (const kept of [fresh, recentRemoved, linkedButMarked, postGone]) expect(exists(kept)).toBe(true);
    expect(await prisma.storedFile.findUnique({ where: { id: stale } })).toBeNull();
    expect((await prisma.storedFile.findUniqueOrThrow({ where: { id: postGone } })).removedAt).toEqual(now);
    expect(await prisma.storedFile.findUnique({ where: { id: linkedButMarked } })).not.toBeNull();
  });
});
