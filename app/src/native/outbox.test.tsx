import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const flags = vi.hoisted(() => ({ keeps: true }));
vi.mock("./platform", () => ({ isNative: () => flags.keeps, keepsCopy: () => flags.keeps, usesCopy: () => flags.keeps }));

import { ApiError, BackendUnreachableError, SessionExpiredError, setToken } from "../data/api/apiClient";
import type { Material } from "../features/teacherApp/material";
import { ChangesView } from "./ChangesRow";
import {
  clearRefusedUploads, dropOutbox, isWaitingUpload, mergeOutbox, outboxCounts, outboxFile, outboxItems, postOrKeep, refusedPostLine,
  refusedUploadLine, sendOutbox, sendPost, shareOrKeep, outboxDraft, uploadWithKey, waitingPosts, type PostDraft, type PostIo, type ShareDraft,
} from "./outbox";
import { db } from "./store";
import type { UploadOut } from "../features/files/types";
import { markAway, resetReach } from "./reach";
import { createVault, lockNow, setRoundsForTests, unlock, wipeAll, wipePerson } from "./vault";

const teacher = { userId: "t1", username: "sara", name: "Sara", kind: "teacher" as const, secret: "pass-one", birthDate: null, token: "tok", user: { id: "t1" } };
const draft = (text = "%PDF notes", name = "notes.pdf"): ShareDraft => ({ file: new File([text], name, { type: "application/pdf" }), title: "Week 1", note: "", classIds: ["bca1a"] });
const made = (key: string): Material => ({ id: "m-" + key, title: "Week 1", note: "", files: [{ id: "f", name: "notes.pdf", kind: "pdf", mimeType: "application/pdf", sizeBytes: 10, caption: "", hasPreview: false }], classIds: ["bca1a"], createdAt: "x", updatedAt: "x" });
const down = () => Promise.reject(new BackendUnreachableError());

beforeEach(async () => {
  flags.keeps = true;
  setRoundsForTests(1000);
  resetReach();
  await wipeAll();
  await createVault(teacher);
  setToken("tok");
});
afterEach(() => { setToken(null); vi.unstubAllGlobals(); });

describe("shareOrKeep", () => {
  it("sends with a key and returns the college's answer", async () => {
    const send = vi.fn(async (_d: ShareDraft, key: string) => made(key));
    const m = await shareOrKeep(draft(), send);
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][1]).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(isWaitingUpload(m)).toBe(false);
    expect(await outboxItems()).toEqual([]);
  });

  it("with no answer keeps it sealed and shows it as shared, waiting", async () => {
    const m = await shareOrKeep(draft("secret words"), down);
    expect(isWaitingUpload(m)).toBe(true);
    expect(m).toMatchObject({ title: "Week 1", classIds: ["bca1a"] });
    expect(m.files.map((f) => f.name)).toEqual(["notes.pdf"]);
    expect(await (await outboxFile(m.id)).text()).toBe("secret words");
    expect((await mergeOutbox([made("a")])).map((x) => x.id)).toEqual([m.id, "m-a"]);
    expect((await outboxCounts()).toSend).toBe(1);
  });

  it("keeps it on 502, 503 and 504 too", async () => {
    for (const status of [502, 503, 504]) {
      resetReach();
      const m = await shareOrKeep(draft(), () => Promise.reject(new ApiError("x", status, null, null)));
      expect(isWaitingUpload(m)).toBe(true);
    }
    expect((await outboxItems()).length).toBe(3);
  });

  it("a refusal shows straight away and keeps nothing", async () => {
    await expect(shareOrKeep(draft(), () => Promise.reject(new ApiError("Pick classes you teach.", 422, null, null)))).rejects.toThrow("Pick classes you teach.");
    expect(await outboxItems()).toEqual([]);
  });

  it("does not keep when the vault is locked, is not a teacher's, or the browser keeps no copy", async () => {
    lockNow();
    await expect(shareOrKeep(draft(), down)).rejects.toBeInstanceOf(BackendUnreachableError);
    await wipeAll();
    await createVault({ ...teacher, userId: "s1", kind: "student", birthDate: "2006-01-01" });
    await expect(shareOrKeep(draft(), down)).rejects.toBeInstanceOf(BackendUnreachableError);
    await wipeAll();
    await createVault(teacher);
    flags.keeps = false;
    vi.stubGlobal("window", { location: { origin: "https://college.test" } }); // the dev-only words of the error read it
    await expect(shareOrKeep(draft(), down)).rejects.toBeInstanceOf(BackendUnreachableError);
  });

  it("when the college is known to be away it keeps without trying", async () => {
    markAway();
    const send = vi.fn(down);
    expect(isWaitingUpload(await shareOrKeep(draft(), send))).toBe(true);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("sendOutbox", () => {
  it("sends each once, oldest first, with the key it was kept with, then forgets it", async () => {
    await shareOrKeep({ ...draft("one"), title: "First" }, down, new Date("2026-11-22T09:00:00Z"));
    resetReach();
    await shareOrKeep({ ...draft("two"), title: "Second" }, down, new Date("2026-11-22T10:00:00Z"));
    const keys = (await outboxItems()).map((i) => i.key);
    const sent: { title: string; key: string; text: string }[] = [];
    expect(await sendOutbox(async (d, key) => { sent.push({ title: d.title, key, text: await d.file.text() }); return made(key); })).toBe(2);
    expect(sent).toEqual([{ title: "First", key: keys[0], text: "one" }, { title: "Second", key: keys[1], text: "two" }]);
    expect(await outboxItems()).toEqual([]);
  });

  it("a retry after no answer uses the same key", async () => {
    await shareOrKeep(draft(), down);
    const [{ key }] = await outboxItems();
    expect(await sendOutbox(down)).toBe(0);
    const send = vi.fn(async (_d: ShareDraft, k: string) => made(k));
    expect(await sendOutbox(send)).toBe(1);
    expect(send.mock.calls[0][1]).toBe(key);
  });

  it("an ended session (401) stops and keeps it for the next sign-in", async () => {
    await shareOrKeep(draft(), down);
    expect(await sendOutbox(() => Promise.reject(new SessionExpiredError("gone")))).toBe(0);
    expect((await outboxCounts()).toSend).toBe(1);
    expect((await outboxCounts()).refused).toEqual([]);
  });

  it("a refusal lands in 'not shared' with the college's words, and OK clears it", async () => {
    await shareOrKeep(draft(), down);
    expect(await sendOutbox(() => Promise.reject(new ApiError("You no longer teach BCA 1st sem · A.", 422, null, null)))).toBe(0);
    const c = await outboxCounts();
    expect(c.toSend).toBe(0);
    expect(c.refused[0].answer).toEqual({ status: 422, message: "You no longer teach BCA 1st sem · A." });
    expect(await mergeOutbox([])).toEqual([]);
    const html = renderToStaticMarkup(<ChangesView state={{ toSend: 0, notApplied: [], refusedUploads: c.refused, lastUpdated: null }} now={new Date()} look={{ line: "l", button: "b" }} open onOpen={() => {}} onOk={() => {}} />);
    expect(html).toContain("Week 1 was not shared: You no longer teach BCA 1st sem · A.");
    // Not sent again.
    const send = vi.fn(async (_d: ShareDraft, k: string) => made(k));
    await sendOutbox(send);
    expect(send).not.toHaveBeenCalled();
    await clearRefusedUploads();
    expect(await outboxItems()).toEqual([]);
  });

  it("too many tries (429) stops and keeps it waiting", async () => {
    await shareOrKeep(draft(), down);
    await sendOutbox(() => Promise.reject(new ApiError("slow down", 429, null, null)));
    expect((await outboxCounts()).toSend).toBe(1);
  });

  it("sends nothing while signed out or locked", async () => {
    await shareOrKeep(draft(), down);
    const send = vi.fn(async (_d: ShareDraft, k: string) => made(k));
    setToken(null);
    expect(await sendOutbox(send)).toBe(0);
    setToken("tok");
    lockNow();
    expect(await sendOutbox(send)).toBe(0);
    expect(send).not.toHaveBeenCalled();
    await unlock(teacher.secret, null);
    expect(await sendOutbox(send)).toBe(1);
  });

  it("the teacher can delete one before it goes", async () => {
    const m = await shareOrKeep(draft(), down);
    await dropOutbox(m.id);
    expect(await outboxItems()).toEqual([]);
  });

  it("another person signing in on this browser finds none of them", async () => {
    await shareOrKeep(draft("sara's"), down);
    await wipePerson();
    await createVault({ ...teacher, userId: "t2", username: "rohan" });
    expect(await outboxItems()).toEqual([]);
    expect((await outboxCounts()).toSend).toBe(0);
  });
});

describe("uploadWithKey", () => {
  it("posts the file to the normal upload route with its Idempotency-Key", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal("window", { location: { origin: "https://college.test" } });
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => { calls.push({ url: String(url), init }); return new Response(JSON.stringify(made("k")), { status: 201 }); });
    await uploadWithKey(draft(), "abcDEF123_-xyz");
    expect(calls[0].url).toContain("/api/materials/mine?name=notes.pdf&title=Week+1&classes=bca1a");
    expect(calls[0].init.method).toBe("POST");
    const h = new Headers(calls[0].init.headers);
    expect(h.get("Idempotency-Key")).toBe("abcDEF123_-xyz");
    expect(h.get("Content-Type")).toBe("application/pdf");
  });
});

// ---- whole posts: several files and the texts, homework or material -------------------------------------------

const pdf = (text: string, name: string) => new File([text], name, { type: "application/pdf" });
const jpeg = (text: string) => new Blob([text], { type: "image/jpeg" });
const matPost = (): PostDraft => ({
  area: "material", label: "BCA 1st sem · A",
  body: { title: "Week 1", note: "Read first", classIds: ["bca1a"] },
  files: [
    { blob: pdf("one", "a.pdf"), name: "a.pdf", caption: "Chapter 1", preview: null },
    { blob: new File(["two"], "b.png", { type: "image/png" }), name: "b.png", caption: "", preview: jpeg("tiny") },
    { blob: pdf("three", "c.pdf"), name: "c.pdf", caption: "Last", preview: null },
  ],
});
const hwPost = (): PostDraft => ({
  area: "homework", label: "BCA 1st sem · A · Maths",
  body: { classId: "bca1a", subjectId: "s1", title: "Exercise 4.2", details: "Do all", dueDate: "2026-11-26" },
  files: [{ blob: pdf("sheet", "sheet.pdf"), name: "sheet.pdf", caption: "Questions", preview: null }],
});

type Call = { what: "upload" | "create"; key: string; name?: string; preview?: boolean; area?: string; body?: Record<string, unknown> };
/** A fake college: every call is noted; `fail` can make calls of one kind go wrong. */
function college() {
  const calls: Call[] = [];
  const state: { fail: ((c: Call) => Promise<never> | null) | null } = { fail: null };
  const io: PostIo = {
    upload: async (p, key) => {
      const c: Call = { what: "upload", key, name: p.name, preview: !!p.preview };
      calls.push(c);
      const f = state.fail?.(c);
      if (f) return f;
      return { id: `u-${p.name}`, name: p.name, kind: "pdf", mimeType: p.body.type, sizeBytes: p.body.size, hasPreview: !!p.preview } as UploadOut;
    },
    create: async (area, body, key) => {
      const c: Call = { what: "create", key, area, body };
      calls.push(c);
      const f = state.fail?.(c);
      if (f) return f;
      return { id: "made" };
    },
  };
  return { calls, state, io, send: (d: PostDraft, key: string) => sendPost(d, key, io) };
}
const lostReply = (c: Call) => (c.what === "create" ? down() : null);

describe("sendPost", () => {
  it("sends each file with its own key, then the post naming them in order, with the post's key", async () => {
    const c = college();
    await sendPost(matPost(), "K", c.io);
    expect(c.calls.map((x) => [x.what, x.key])).toEqual([["upload", "K_f0"], ["upload", "K_f1"], ["upload", "K_f2"], ["create", "K_post"]]);
    expect(c.calls[1].preview).toBe(true);
    expect(c.calls[0].preview).toBe(false);
    expect(c.calls[3].area).toBe("material");
    expect(c.calls[3].body).toEqual({
      title: "Week 1", note: "Read first", classIds: ["bca1a"],
      files: [{ uploadId: "u-a.pdf", caption: "Chapter 1" }, { uploadId: "u-b.png", caption: "" }, { uploadId: "u-c.pdf", caption: "Last" }],
    });
  });
  it("stops at a file the college refuses and sends no post", async () => {
    const c = college();
    c.state.fail = (x) => (x.name === "b.png" ? Promise.reject(new ApiError("This file is not really a PNG", 422, null, null)) : null);
    await expect(sendPost(matPost(), "K", c.io)).rejects.toThrow("not really a PNG");
    expect(c.calls.some((x) => x.what === "create")).toBe(false);
  });
});

describe("postOrKeep", () => {
  it("sends straight away when the college answers, and keeps nothing", async () => {
    const c = college();
    expect(await postOrKeep(matPost(), c.send)).toBe("sent");
    expect(await outboxItems()).toEqual([]);
  });

  it("uses the key it is given (so a browser's second try is the same post)", async () => {
    const c = college();
    await postOrKeep(hwPost(), c.send, "given-key-1");
    expect(c.calls.map((x) => x.key)).toEqual(["given-key-1_f0", "given-key-1_post"]);
  });

  it("when the reply to the post is lost it keeps the whole post sealed, and shows it as shared, waiting", async () => {
    const c = college();
    c.state.fail = lostReply;
    expect(await postOrKeep(matPost(), c.send)).toBe("kept");
    const [item] = await outboxItems();
    expect(item.post?.files.map((f) => f.name)).toEqual(["a.pdf", "b.png", "c.pdf"]);
    const [m] = await mergeOutbox([]);
    expect(isWaitingUpload(m)).toBe(true);
    expect(m).toMatchObject({ title: "Week 1", note: "Read first", classIds: ["bca1a"] });
    expect(m.files.map((f) => [f.name, f.caption])).toEqual([["a.pdf", "Chapter 1"], ["b.png", ""], ["c.pdf", "Last"]]);
    expect(await (await outboxFile(m.id, m.files[1].id)).text()).toBe("two");
    expect(await (await outboxFile(m.id, m.files[2].id)).text()).toBe("three");
    expect((await outboxCounts()).toSend).toBe(1);
  });

  it("a resend after a lost reply uses the same keys, so nothing is made twice", async () => {
    const first = college();
    first.state.fail = lostReply;
    await postOrKeep(matPost(), first.send);
    const second = college();
    expect(await sendOutbox(uploadWithKey, second.send)).toBe(1);
    expect(second.calls.map((x) => [x.what, x.key])).toEqual(first.calls.map((x) => [x.what, x.key]));
    expect(second.calls[1].preview).toBe(true); // the small copy of the picture was kept too
    expect(await outboxItems()).toEqual([]);
  });

  it("a homework post waits too, and is not shown among the material", async () => {
    const c = college();
    c.state.fail = lostReply;
    expect(await postOrKeep(hwPost(), c.send)).toBe("kept");
    expect(await mergeOutbox([made("a")])).toHaveLength(1);
    const [w] = await waitingPosts("homework");
    expect(w.post?.label).toBe("BCA 1st sem · A · Maths");
    expect(w.post?.body).toMatchObject({ title: "Exercise 4.2", dueDate: "2026-11-26" });
    expect(await waitingPosts("material")).toEqual([]);
  });

  it("a refusal shows straight away and keeps nothing", async () => {
    const c = college();
    c.state.fail = (x) => (x.what === "create" ? Promise.reject(new ApiError("Pick classes you teach.", 422, null, null)) : null);
    await expect(postOrKeep(matPost(), c.send)).rejects.toThrow("Pick classes you teach.");
    expect(await outboxItems()).toEqual([]);
  });

  it("when the college is known to be away it keeps without trying", async () => {
    markAway();
    const c = college();
    expect(await postOrKeep(matPost(), c.send)).toBe("kept");
    expect(c.calls).toEqual([]);
  });

  it("a browser never stores a post: it shows the error and the form stays filled", async () => {
    flags.keeps = false;
    vi.stubGlobal("window", { location: { origin: "https://college.test" } });
    const c = college();
    c.state.fail = lostReply;
    await expect(postOrKeep(matPost(), c.send)).rejects.toBeInstanceOf(BackendUnreachableError);
    markAway();
    await expect(postOrKeep(matPost(), c.send)).rejects.toBeDefined();
    expect(await (await db()).getAllKeys("outbox")).toEqual([]);
  });

  it("does not keep when the vault is locked or is not a teacher's", async () => {
    const c = college();
    c.state.fail = lostReply;
    lockNow();
    await expect(postOrKeep(matPost(), c.send)).rejects.toBeInstanceOf(BackendUnreachableError);
    await wipeAll();
    await createVault({ ...teacher, userId: "s1", kind: "student", birthDate: "2006-01-01" });
    await expect(postOrKeep(matPost(), c.send)).rejects.toBeInstanceOf(BackendUnreachableError);
    expect(await (await db()).getAllKeys("outbox")).toEqual([]);
  });
});

describe("sending kept posts", () => {
  it("an old kept file and a kept post both go, each by its own way", async () => {
    await shareOrKeep(draft("old one"), down, new Date("2026-11-22T09:00:00Z"));
    resetReach();
    const c = college();
    c.state.fail = lostReply;
    await postOrKeep(hwPost(), c.send);
    c.state.fail = null;
    const legacy = vi.fn(async (_d: ShareDraft, k: string) => made(k));
    expect(await sendOutbox(legacy, c.send)).toBe(2);
    expect(legacy).toHaveBeenCalledOnce();
    expect(await legacy.mock.calls[0][0].file.text()).toBe("old one");
    expect(await outboxItems()).toEqual([]);
  });

  it("no answer or an ended session keeps the post for later, with the same key", async () => {
    const c = college();
    c.state.fail = lostReply;
    await postOrKeep(hwPost(), c.send);
    const [{ key }] = await outboxItems();
    expect(await sendOutbox(uploadWithKey, () => Promise.reject(new SessionExpiredError("gone")))).toBe(0);
    expect(await sendOutbox(uploadWithKey, c.send)).toBe(0);
    c.state.fail = null;
    c.calls.length = 0;
    resetReach();
    expect(await sendOutbox(uploadWithKey, c.send)).toBe(1);
    expect(c.calls.map((x) => x.key)).toEqual([`${key}_f0`, `${key}_post`]);
  });

  it("a due date that has passed by then is refused: 'Not sent: due date passed', the files stay, and the row offers Change date", async () => {
    const c = college();
    c.state.fail = lostReply;
    await postOrKeep(hwPost(), c.send);
    const refuse = async () => { throw new ApiError("The due date cannot be in the past", 422, null, null); };
    expect(await sendOutbox(uploadWithKey, refuse)).toBe(0);
    const [w] = await waitingPosts("homework");
    expect(w.answer?.status).toBe(422);
    expect(refusedPostLine(w)).toBe("Not sent: due date passed");
    // It is on the homework list for Change date, not on the Settings line, and OK there leaves it be.
    expect((await outboxCounts()).refused).toEqual([]);
    expect((await outboxCounts()).toSend).toBe(0);
    await clearRefusedUploads();
    expect(await waitingPosts("homework")).toHaveLength(1);
    // Not sent again by itself.
    const again = college();
    expect(await sendOutbox(uploadWithKey, again.send)).toBe(0);
    expect(again.calls).toEqual([]);
    // Change date: the draft comes back with its files. The kept copy stays until the new post has gone.
    const back = await outboxDraft(w.key);
    expect(back?.body).toMatchObject({ title: "Exercise 4.2", dueDate: "2026-11-26" });
    expect(back?.label).toBe("BCA 1st sem · A · Maths");
    expect(back?.files.map((f) => [f.name, f.caption, f.blob.type])).toEqual([["sheet.pdf", "Questions", "application/pdf"]]);
    expect(await back!.files[0].blob.text()).toBe("sheet");
    expect(await outboxItems()).toHaveLength(1);
    await dropOutbox(w.key);
    expect(await outboxItems()).toEqual([]);
  });

  it("another refusal of a post goes to the Settings line with the college's words, and OK clears it", async () => {
    const c = college();
    c.state.fail = lostReply;
    await postOrKeep(matPost(), c.send);
    expect(await sendOutbox(uploadWithKey, async () => { throw new ApiError("You no longer teach BCA 1st sem · A.", 422, null, null); })).toBe(0);
    const { refused } = await outboxCounts();
    expect(refused).toHaveLength(1);
    expect(refusedUploadLine(refused[0])).toBe("Week 1 was not sent: You no longer teach BCA 1st sem · A.");
    await clearRefusedUploads();
    expect(await outboxItems()).toEqual([]);
  });

  it("a refused due date on material is an ordinary refusal (Change date is for homework)", async () => {
    const c = college();
    c.state.fail = lostReply;
    await postOrKeep(matPost(), c.send);
    await sendOutbox(uploadWithKey, async () => { throw new ApiError("The due date cannot be in the past", 422, null, null); });
    expect((await outboxCounts()).refused).toHaveLength(1);
  });

  it("another person signing in on this browser finds none of the posts", async () => {
    const c = college();
    c.state.fail = lostReply;
    await postOrKeep(hwPost(), c.send);
    await wipePerson();
    await createVault({ ...teacher, userId: "t2", username: "rohan" });
    expect(await waitingPosts("homework")).toEqual([]);
    expect(await outboxDraft("nothing")).toBeNull();
  });

  it("a waiting post can be deleted before it goes", async () => {
    const c = college();
    c.state.fail = lostReply;
    await postOrKeep(matPost(), c.send);
    const [m] = await mergeOutbox([]);
    await dropOutbox(m.id);
    expect(await outboxItems()).toEqual([]);
  });
});
