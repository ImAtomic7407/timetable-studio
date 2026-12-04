import { beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ list: [] as { path: string; init: RequestInit }[], fail: null as null | ((path: string) => Error | null) }));
vi.mock("../../data/api/apiClient", () => ({
  apiRequest: vi.fn(async (path: string, init: RequestInit) => {
    calls.list.push({ path, init });
    const err = calls.fail?.(path);
    if (err) throw err;
    if (path.startsWith("/api/drive/config")) return { enabled: true, extra: 1 };
    if (path.includes("/preview")) return undefined;
    return { id: "up1", name: "a.png", kind: "png", mimeType: "image/png", sizeBytes: 3, hasPreview: false };
  }),
}));

import { driveConfig, uploadBlob, uploadNew } from "./uploadApi";
import { addPicked, type Picked } from "./picked";
import type { UploadOut } from "./types";
import { WRITE_KEY } from "@core";
import { newItemId } from "../../native/queue";

const png = new File(["abc"], "My photo #1.png", { type: "image/png" });
const small = new Blob(["j"], { type: "image/jpeg" });
const header = (i: number, name: string) => new Headers(calls.list[i].init.headers).get(name);

beforeEach(() => { calls.list = []; calls.fail = null; });

describe("uploading one file", () => {
  it("sends the bytes as they are, with the name in the query and the item's key", async () => {
    const out = await uploadBlob({ body: png, name: png.name, preview: null }, "k1_f0");
    expect(out.id).toBe("up1");
    expect(calls.list).toHaveLength(1);
    expect(calls.list[0].path).toBe("/api/uploads?name=My%20photo%20%231.png");
    expect(calls.list[0].init.method).toBe("POST");
    expect(calls.list[0].init.body).toBe(png);
    expect(header(0, "Content-Type")).toBe("image/png");
    expect(header(0, "Idempotency-Key")).toBe("k1_f0");
  });

  it("sends no key when none is given, and falls back to a plain byte type", async () => {
    await uploadBlob({ body: new Blob(["x"]), name: "a.pdf", preview: null });
    expect(header(0, "Idempotency-Key")).toBeNull();
    expect(header(0, "Content-Type")).toBe("application/octet-stream");
  });

  it("puts the small copy on the upload just made", async () => {
    await uploadBlob({ body: png, name: png.name, preview: small }, "k1_f0");
    expect(calls.list.map((c) => c.path)).toEqual(["/api/uploads?name=My%20photo%20%231.png", "/api/uploads/up1/preview"]);
    expect(calls.list[1].init.method).toBe("PUT");
    expect(calls.list[1].init.body).toBe(small);
    expect(header(1, "Content-Type")).toBe("image/jpeg");
  });

  it("a small copy the college would not take never stops the post: the file is still uploaded", async () => {
    calls.fail = (p) => (p.includes("/preview") ? new Error("too big") : null);
    const out = await uploadBlob({ body: png, name: png.name, preview: small }, "k1_f0");
    expect(out.id).toBe("up1");
    expect(out.hasPreview).toBe(false);
  });

  it("a refused file is a refusal for the post", async () => {
    calls.fail = () => new Error("This file is not really a PDF");
    await expect(uploadBlob({ body: png, name: "a.pdf", preview: null }, "k")).rejects.toThrow("not really a PDF");
  });
});

describe("uploading the new files of a post", () => {
  const rows = (): Picked[] => {
    const list = addPicked([], [new File(["a"], "a.pdf"), new File(["b"], "b.png")], "computer");
    return [{ key: "s1", fileId: "f1", name: "old.pdf", sizeBytes: 5, kind: "pdf", from: "saved", caption: "Old", refusal: null, preview: null }, ...list];
  };
  it("sends only the new files, each with its own key from the post's key, and names all of them in order", async () => {
    const list = rows();
    const sent: { name: string; key?: string }[] = [];
    const up = async (p: { name: string }, key?: string) => { sent.push({ name: p.name, key }); return { id: `u-${p.name}` } as UploadOut; };
    const refs = await uploadNew(list, "K", up);
    expect(sent).toEqual([{ name: "a.pdf", key: "K_f1" }, { name: "b.png", key: "K_f2" }]);
    expect(refs).toEqual([{ fileId: "f1", caption: "Old" }, { uploadId: "u-a.pdf", caption: "" }, { uploadId: "u-b.png", caption: "" }]);
  });
  it("every file key made from a real try's key is one the server takes (a colon was refused: nothing could be posted)", async () => {
    const list = addPicked([], Array.from({ length: 10 }, (_, i) => new File(["a"], `p${i}.pdf`)), "computer");
    const keys: string[] = [];
    await uploadNew(list, newItemId(), async (_p, key) => { keys.push(key!); return { id: "x" } as UploadOut; });
    expect(keys).toHaveLength(10);
    for (const k of keys) expect(k).toMatch(WRITE_KEY);
  });
  it("sending again after a lost reply uses the same keys, so nothing is stored twice", async () => {
    const list = rows();
    const keys: string[][] = [[], []];
    for (const round of [0, 1]) await uploadNew(list, "K", async (_p, key) => { keys[round].push(key!); return { id: "x" } as UploadOut; });
    expect(keys[1]).toEqual(keys[0]);
  });
  it("hands each picture's small copy along with it", async () => {
    const list = rows();
    list[2] = { ...list[2], preview: small };
    const got: (Blob | null)[] = [];
    await uploadNew(list, "K", async (p) => { got.push(p.preview); return { id: "x" } as UploadOut; });
    expect(got).toEqual([null, small]);
  });
  it("stops at the first file the college refuses", async () => {
    await expect(uploadNew(rows(), "K", async () => { throw new Error("This file is not really a PDF"); })).rejects.toThrow("not really a PDF");
  });
});

describe("whether Google Drive is on", () => {
  it("reads the college's setting", async () => {
    expect(await driveConfig()).toEqual({ enabled: true });
  });
  it("is off when the setting cannot be read", async () => {
    calls.fail = () => new Error("no");
    expect(await driveConfig()).toEqual({ enabled: false });
  });
});
