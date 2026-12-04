import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const flags = vi.hoisted(() => ({ keeps: true }));
vi.mock("./platform", () => ({ isNative: () => flags.keeps, keepsCopy: () => flags.keeps, usesCopy: () => flags.keeps }));

import { ApiError, BackendUnreachableError } from "../data/api/apiClient";
import { KEPT_CAP_BYTES, keepFile, keptBytes, keptFile, fileIds, pruneKept, withKeptFile } from "./keptFiles";
import { db } from "./store";
import { createVault, lockNow, setRoundsForTests, unlock, wipeAll, wipePerson } from "./vault";

const base = { username: "ana", name: "Ana", secret: "pass-one", birthDate: "2006-01-01", token: "t", user: { id: "u1" } };
const student = { ...base, userId: "u1", kind: "student" as const };
const pdf = (text: string) => new Blob([text], { type: "application/pdf" });
const down = () => Promise.reject(new BackendUnreachableError());

beforeEach(async () => {
  flags.keeps = true;
  setRoundsForTests(1000);
  await wipeAll();
  await createVault(student);
});

describe("kept files", () => {
  it("keeps a file opened while the college answers, sealed", async () => {
    const got = await withKeptFile("m1", async () => pdf("hello"));
    expect(await got.text()).toBe("hello");
    const raw = await (await db()).get("files", "f:m1");
    expect(raw).toBeTruthy();
    expect(new TextDecoder().decode(raw.ct)).not.toContain("hello");
    expect(await keptBytes()).toBe(5);
  });

  it("with no answer, opens the kept copy, again and again", async () => {
    await withKeptFile("m1", async () => pdf("notes"));
    for (let i = 0; i < 3; i++) {
      const b = await withKeptFile("m1", down);
      expect(await b.text()).toBe("notes");
      expect(b.type).toBe("application/pdf");
    }
    const b = await withKeptFile("m1", () => Promise.reject(new ApiError("bad gateway", 503, null, null)));
    expect(await b.text()).toBe("notes");
  });

  it("with no answer and nothing kept, the error goes on", async () => {
    await expect(withKeptFile("m9", down)).rejects.toBeInstanceOf(BackendUnreachableError);
  });

  it("a refusal is never covered by the kept copy", async () => {
    await withKeptFile("m1", async () => pdf("old"));
    await expect(withKeptFile("m1", () => Promise.reject(new ApiError("gone", 404, null, null)))).rejects.toBeInstanceOf(ApiError);
    await expect(withKeptFile("m1", () => Promise.reject(new ApiError("no", 403, null, null)))).rejects.toBeInstanceOf(ApiError);
  });

  it("over 200 MB the file opened longest ago goes first", async () => {
    const big = Math.floor(KEPT_CAP_BYTES / 2) - 10;
    await keepFile("a", new Blob([new Uint8Array(big)]), new Date(1000));
    await keepFile("b", new Blob([new Uint8Array(big)]), new Date(2000));
    await keptFile("a", new Date(3000)); // a opened again: b is now the oldest
    await keepFile("c", new Blob([new Uint8Array(big)]), new Date(4000));
    expect(await keptFile("b")).toBeNull();
    expect(await keptFile("a")).not.toBeNull();
    expect(await keptFile("c")).not.toBeNull();
    expect(await keptBytes()).toBeLessThanOrEqual(KEPT_CAP_BYTES);
  }, 30_000);

  it("a file bigger than the cap is not kept", async () => {
    await keepFile("huge", { size: KEPT_CAP_BYTES + 1, type: "x", arrayBuffer: async () => new ArrayBuffer(0) } as unknown as Blob);
    expect(await keptFile("huge")).toBeNull();
  });

  it("files gone from the material list are dropped", async () => {
    await keepFile("m1", pdf("one"));
    await keepFile("m2", pdf("two"));
    await pruneKept(fileIds([{ subject: "Maths", items: [{ id: "x", files: [{ id: "m2", hasPreview: false }] }] }]));
    expect(await keptFile("m1")).toBeNull();
    expect(await (await keptFile("m2"))!.text()).toBe("two");
  });

  it("a locked vault keeps and shows nothing", async () => {
    await keepFile("m1", pdf("one"));
    lockNow();
    await withKeptFile("m2", async () => pdf("two"));
    expect(await keptFile("m1")).toBeNull();
    await unlock(student.secret, student.birthDate);
    expect(await keptFile("m2")).toBeNull();
    expect(await keptFile("m1")).not.toBeNull();
  });

  it("a teacher's vault never keeps material files", async () => {
    await wipeAll();
    await createVault({ ...base, userId: "t1", kind: "teacher", birthDate: null });
    await withKeptFile("m1", async () => pdf("x"));
    expect(await keptBytes()).toBe(0);
  });

  it("a browser that keeps no copy keeps no files", async () => {
    flags.keeps = false;
    await withKeptFile("m1", async () => pdf("x"));
    expect(await keptBytes()).toBe(0);
  });

  it("the next person on this browser finds none of the last one's files", async () => {
    await keepFile("m1", pdf("ana's"));
    await wipePerson();
    await createVault({ ...student, userId: "u2", username: "ben" });
    expect(await keptBytes()).toBe(0);
    expect(await keptFile("m1")).toBeNull();
  });

  it("reads every file id from the material and homework parts, and the small copies that exist, and ignores anything odd", () => {
    const material = [{ subject: "Maths", items: [{ id: "p1", files: [{ id: "a", hasPreview: true }, { id: "b", hasPreview: false }, { id: 3 }] }, { id: "p2", files: null }] }, null];
    expect(fileIds(material)).toEqual(["a", "a:p", "b"]);
    const homework = { open: [{ id: "h1", files: [{ id: "c", hasPreview: true }] }], past: [{ id: "h2" }] };
    expect(fileIds(homework)).toEqual(["c", "c:p"]);
    expect(fileIds(undefined)).toEqual([]);
    expect(fileIds("x")).toEqual([]);
  });

  it("a picture's small copy is kept apart from the picture and goes when its file goes", async () => {
    await keepFile("f1", new Blob(["big"], { type: "image/jpeg" }));
    await keepFile("f1:p", new Blob(["small"], { type: "image/jpeg" }));
    expect(await (await keptFile("f1:p"))!.text()).toBe("small");
    expect(await (await keptFile("f1"))!.text()).toBe("big");
    await pruneKept(fileIds([{ items: [{ files: [{ id: "f1", hasPreview: true }] }] }]));
    expect(await keptFile("f1:p")).not.toBeNull();
    await pruneKept(fileIds([{ items: [{ files: [{ id: "f1", hasPreview: false }] }] }]));
    expect(await keptFile("f1")).not.toBeNull();
    expect(await keptFile("f1:p")).toBeNull();
    await pruneKept([]);
    expect(await keptFile("f1")).toBeNull();
  });
});
