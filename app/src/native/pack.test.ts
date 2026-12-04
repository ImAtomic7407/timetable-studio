import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const flags = vi.hoisted(() => ({ native: true }));
vi.mock("./platform", () => ({ isNative: () => flags.native, keepsCopy: () => flags.native, usesCopy: () => flags.native }));

import { apiRequest, BackendUnreachableError, setToken } from "../data/api/apiClient";
import { answerFromPack, lastUpdated, packPart, paintFirst, refreshPack } from "./pack";
import { photoUrl, syncPhotos } from "./photos";
import { ANSWER_MS, isAway, onBack, resetReach } from "./reach";
import { db } from "./store";
import { keepFile, keptFile } from "./keptFiles";
import { createVault, setRoundsForTests, unlock, wipeAll } from "./vault";

type Server = { kind: "student" | "teacher"; parts: Record<string, { v: string; body: unknown }>; down: boolean; status: number };
const server: Server = { kind: "student", parts: {}, down: false, status: 200 };
const log: string[] = [];
const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { "Content-Type": "application/json" } });

const fetchMock = vi.fn(async (url: string) => {
  const path = String(url).replace(/^https?:\/\/[^/]+/, "");
  log.push(path);
  if (server.down) throw new TypeError("Failed to fetch");
  if (server.status !== 200) return new Response("", { status: server.status });
  if (path === "/api/pack") return json({ kind: server.kind, parts: Object.fromEntries(Object.entries(server.parts).map(([k, p]) => [k, p.v])), serverTime: "x" });
  const m = /^\/api\/pack\/([a-z]+)$/.exec(path);
  if (m && server.parts[m[1]]) return json(server.parts[m[1]].body);
  if (path === "/api/student/home") return json({ fresh: true });
  return json({}, 404);
});

const ana = { userId: "u1", username: "ana", name: "Ana", kind: "student" as const, secret: "pass-one", birthDate: "2006-01-01", token: "tok-1", user: { id: "u1" } };

beforeEach(async () => {
  flags.native = true;
  setRoundsForTests(1000);
  await wipeAll();
  resetReach();
  log.length = 0;
  fetchMock.mockClear();
  server.kind = "student";
  server.down = false;
  server.status = 200;
  server.parts = {
    home: { v: "h1", body: { me: { name: "Ana Secret" } } },
    card: { v: "c1", body: { code: "CODE" } },
    attendance: { v: "a1", body: { summary: { present: 1, total: 2 }, registers: [{ date: "2026-11-19", period: 1, subjectName: "Maths" }] } },
  };
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("window", { location: { origin: "https://college.test" } });
  setToken("tok-1");
  await createVault(ana);
  expect(await unlock("pass-one", "2006-01-01")).toBe("ok");
});
afterEach(() => {
  resetReach();
  setToken(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("refreshPack", () => {
  it("fetches every part the first time, then only the parts whose version changed", async () => {
    expect(await refreshPack()).toEqual(["home", "card", "attendance"]);
    log.length = 0;
    expect(await refreshPack()).toEqual([]);
    expect(log).toEqual(["/api/pack"]);

    server.parts.card = { v: "c2", body: { code: "NEW" } };
    log.length = 0;
    expect(await refreshPack()).toEqual(["card"]);
    expect(log).toEqual(["/api/pack", "/api/pack/card"]);
    expect(await packPart("card")).toEqual({ code: "NEW" });
    expect(await packPart("home")).toEqual({ me: { name: "Ana Secret" } });
    expect(await lastUpdated()).toBeInstanceOf(Date);
  });

  it("a student's kept files, and small copies, whose post left the list are dropped at the next update", async () => {
    const f = (id: string, hasPreview = false) => ({ id, hasPreview });
    server.parts.material = { v: "m1", body: [{ subject: "Maths", items: [{ id: "p1", files: [f("keep", true), f("gone")] }] }] };
    server.parts.homework = { v: "w1", body: { open: [{ id: "h1", files: [f("hw")] }], past: [] } };
    await refreshPack();
    for (const id of ["keep", "keep:p", "gone", "hw"]) await keepFile(id, new Blob([id]));
    server.parts.material = { v: "m2", body: [{ subject: "Maths", items: [{ id: "p1", files: [f("keep", true)] }] }] };
    await refreshPack();
    expect(await keptFile("gone")).toBeNull();
    expect(await keptFile("keep")).not.toBeNull();
    expect(await keptFile("keep:p")).not.toBeNull();
    // Homework did not change, but its file is still on the list, so it stays.
    expect(await keptFile("hw")).not.toBeNull();
    server.parts.homework = { v: "w2", body: { open: [], past: [] } };
    await refreshPack();
    expect(await keptFile("hw")).toBeNull();
    expect(await keptFile("keep")).not.toBeNull();
  });

  it("drops a part the server no longer lists", async () => {
    await refreshPack();
    delete server.parts.card;
    await refreshPack();
    expect(await packPart("card")).toBeUndefined();
  });

  it("keeps nothing readable in the store: the records are sealed", async () => {
    await refreshPack();
    const keys = (await (await db()).getAllKeys("pack")) as string[];
    expect(keys.sort()).toEqual(["_index", "attendance", "card", "home"]);
    for (const k of keys) {
      const rec = await (await db()).get("pack", k);
      expect(Object.keys(rec).sort()).toEqual(["ct", "iv"]);
      expect(new TextDecoder().decode(new Uint8Array(rec.ct))).not.toContain("Secret");
    }
  });

  it("does nothing while the server is away, and a failed index leaves the pack as it was", async () => {
    await refreshPack();
    server.status = 503;
    expect(await refreshPack()).toBeNull();
    expect(await packPart("card")).toEqual({ code: "CODE" });
    server.status = 200;
    server.down = true;
    expect(await refreshPack()).toBeNull();
  });

  it("does nothing while the phone is locked", async () => {
    await unlock("pass-one", "2006-01-01", new Date(Date.now() - 31 * 60_000));
    expect(await refreshPack()).toBeNull();
    expect(log).toEqual([]);
  });

  it("a normal browser never stores anything", async () => {
    flags.native = false;
    expect(await refreshPack()).toBeNull();
    expect(log).toEqual([]);
    expect(await (await db()).count("pack")).toBe(0);
    expect(await packPart("card")).toBeUndefined();
    expect(await answerFromPack("/api/student/home")).toBeUndefined();
  });
});

describe("answering reads when the server does not answer", () => {
  beforeEach(async () => { await refreshPack(); log.length = 0; });

  it("a network error marks the server away and the read is answered from the pack", async () => {
    server.down = true;
    expect(await apiRequest("/api/student/home")).toEqual({ me: { name: "Ana Secret" } });
    expect(isAway()).toBe(true);
  });

  it("a 502, 503 or 504 does the same", async () => {
    for (const status of [502, 503, 504]) {
      resetReach();
      server.status = status;
      expect(await apiRequest("/api/student/card")).toEqual({ code: "CODE" });
      expect(isAway()).toBe(true);
    }
  });

  it("no answer within 6 s does the same", async () => {
    // Shorten only the 6 s wait (real timers are needed for the phone's own database).
    const real = globalThis.setTimeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number, ...a: unknown[]) => real(fn, ms === ANSWER_MS ? 20 : ms, ...a)) as unknown as typeof setTimeout);
    fetchMock.mockImplementationOnce((_u: string, init?: unknown) => new Promise<Response>((_r, rej) => {
      (init as RequestInit).signal!.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")));
    }) as never);
    expect(await apiRequest("/api/student/card")).toEqual({ code: "CODE" });
    expect(isAway()).toBe(true);
  });

  it("while away a read is answered at once with no request", async () => {
    server.down = true;
    await apiRequest("/api/student/home");
    log.length = 0;
    fetchMock.mockClear();
    expect(await apiRequest("/api/student/card")).toEqual({ code: "CODE" });
    expect(await apiRequest("/api/student/attendance?limit=1")).toEqual({ rows: [{ date: "2026-11-19", period: 1, subjectName: "Maths" }] });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a read the phone kept nothing for says it cannot reach the server", async () => {
    server.down = true;
    await expect(apiRequest("/api/student/photo")).rejects.toBeInstanceOf(BackendUnreachableError);
    expect(isAway()).toBe(true);
  });

  it("a write is never answered from the pack and does not mark the server away", async () => {
    server.down = true;
    await expect(apiRequest("/api/student/doubts", { method: "POST", body: "{}" })).rejects.toBeInstanceOf(BackendUnreachableError);
    expect(isAway()).toBe(false);
  });

  it("a normal answer is used as is", async () => {
    expect(await apiRequest("/api/student/home")).toEqual({ fresh: true });
    expect(isAway()).toBe(false);
  });

  it("a locked phone answers nothing from the pack", async () => {
    await unlock("pass-one", "2006-01-01", new Date(Date.now() - 31 * 60_000));
    server.down = true;
    await expect(apiRequest("/api/student/home")).rejects.toBeInstanceOf(BackendUnreachableError);
  });

  it("the browser build never marks the server away", async () => {
    flags.native = false;
    server.down = true;
    await expect(apiRequest("/api/student/home")).rejects.toBeInstanceOf(BackendUnreachableError);
    expect(isAway()).toBe(false);
  });

  it("when the server answers again, onBack fires and reads go to the server", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      server.down = true;
      await apiRequest("/api/student/home");
      const back = vi.fn();
      onBack(back);
      server.down = false;
      server.status = 200;
      // /health is not a pack path: answer it
      fetchMock.mockImplementationOnce(async () => new Response("ok", { status: 200 }));
      await vi.advanceTimersByTimeAsync(15_000);
      expect(back).toHaveBeenCalledTimes(1);
      expect(isAway()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("paintFirst", () => {
  it("shows what was kept, and a late kept answer never replaces a fresh one", async () => {
    await refreshPack();
    const set = vi.fn();
    const done = paintFirst("/api/student/card", set);
    await new Promise((r) => setTimeout(r, 30));
    expect(set).toHaveBeenCalledWith({ code: "CODE" });
    const late = vi.fn();
    paintFirst("/api/student/card", late)();
    await new Promise((r) => setTimeout(r, 30));
    expect(late).not.toHaveBeenCalled();
    done();
  });
});

describe("a teacher's photos", () => {
  const student = (n: number, photo: string | null) => ({ id: `s${n}`, photo });
  const classes = (n: number) => [{ students: Array.from({ length: n }, (_, i) => student(i, "v1")) }];

  it("fetches two requests at a time, 20 students a call, and keeps them sealed", async () => {
    let inFlight = 0;
    let peak = 0;
    fetchMock.mockImplementation(async (url: string) => {
      log.push(String(url));
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 15));
      inFlight--;
      const ids = decodeURIComponent(String(url).split("ids=")[1]).split(",");
      return json({ photos: ids.map((id) => ({ id, v: "v1", jpeg: btoa("jpegbytes") })) });
    });
    await syncPhotos(classes(70));
    expect(log.filter((l) => l.includes("/api/pack/photos"))).toHaveLength(4);
    expect(peak).toBe(2);
    expect(await (await db()).count("photos")).toBe(70);
    const rec = await (await db()).get("photos", "s3");
    expect(Object.keys(rec).sort()).toEqual(["ct", "iv"]);
    expect(await photoUrl("s3")).toMatch(/^blob:/);
    expect(await photoUrl("nobody")).toBeNull();
  });

  it("deletes the picture of a student no longer on the lists, and fetches only what is missing", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      log.push(String(url));
      const ids = decodeURIComponent(String(url).split("ids=")[1]).split(",");
      return json({ photos: ids.map((id) => ({ id, v: "v1", jpeg: btoa("x") })) });
    });
    await syncPhotos(classes(3));
    log.length = 0;
    await syncPhotos([{ students: [student(0, "v1"), student(1, "v1"), student(9, "v1")] }]);
    expect(await (await db()).getAllKeys("photos")).toEqual(["s0", "s1", "s9"]);
    expect(log).toHaveLength(1);
    expect(log[0]).toContain("ids=s9");
  });

  it("does nothing for a student without a photo, or in a browser", async () => {
    await syncPhotos([{ students: [student(1, null)] }]);
    expect(log).toEqual([]);
    flags.native = false;
    expect(await photoUrl("s1")).toBeNull();
  });
});
