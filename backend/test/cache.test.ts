import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { resetDomain, authed, prisma } from "./helpers.js";
import { createAccount } from "../src/services/accounts.js";
import { hashPassword } from "../src/auth/password.js";
import { createApp } from "../src/http/server.js";
import { CacheStore, sizeOf, ANY_TABLE } from "../src/cache/store.js";
import { tablesRead, tablesWritten, rawOnlyReads } from "../src/cache/tables.js";
import { cached, cacheStats, clearCache, noteWrite, _store } from "../src/cache/index.js";
import * as notifications from "../src/services/notifications.js";
import { getTimetableById } from "../src/services/timetables/service.js";

/**
 * The read cache (src/cache): the store's budget and eviction, the table
 * mapping from Prisma calls, clearing on writes through the real Prisma client,
 * and the refusals: one person's answers never reach another, permission
 * checks still run on cached rows, and the stats route is developer only and
 * holds no keys or ids.
 */

describe("store", () => {
  const tags = ["Room"];
  it("keeps to its byte budget, dropping the least recently used new entry first", () => {
    const s = new CacheStore(1000, 0.8, 1);
    s.set("a", 1, 400, tags, 1e12);
    s.set("b", 2, 400, tags, 1e12);
    s.set("c", 3, 400, tags, 1e12);
    expect(s.has("a")).toBe(false);
    expect(s.has("b") && s.has("c")).toBe(true);
    expect(s.stats().bytes).toBeLessThanOrEqual(1000);
    expect(s.stats().evicted).toBe(1);
  });

  it("a value read twice survives a burst of one-off reads", () => {
    const s = new CacheStore(1000, 0.8, 1);
    s.set("hot", "h", 100, tags, 1e12);
    s.get("hot", 0); // second touch: protected
    expect(s.isProtected("hot")).toBe(true);
    for (let i = 0; i < 50; i++) s.set(`cold${i}`, i, 100, tags, 1e12);
    expect(s.has("hot")).toBe(true);
    expect(s.stats().bytes).toBeLessThanOrEqual(1000);
  });

  it("an entry past its time is a miss and is dropped; sweep clears the rest", () => {
    const s = new CacheStore(1000);
    s.set("a", 1, 10, tags, 100);
    s.set("b", 2, 10, tags, 100);
    expect(s.get("a", 50)?.value).toBe(1);
    expect(s.get("a", 100)).toBeUndefined();
    expect(s.sweep(200)).toBe(1);
    expect(s.stats().entries).toBe(0);
  });

  it("clears by table, and raw-SQL entries on any clearing", () => {
    const s = new CacheStore(10_000);
    s.set("rooms", 1, 10, ["Room"], 1e12);
    s.set("users", 2, 10, ["User", "Role"], 1e12);
    s.set("raw", 3, 10, [ANY_TABLE], 1e12);
    expect(s.invalidate(["Role"])).toBe(2); // users + raw
    expect(s.has("rooms")).toBe(true);
    expect(s.has("users") || s.has("raw")).toBe(false);
  });

  it("refuses one value larger than an eighth of the budget", () => {
    const s = new CacheStore(800);
    expect(s.set("big", "x", 101, tags, 1e12)).toBe(false);
    expect(s.has("big")).toBe(false);
    expect(s.stats().tooLarge).toBe(1);
  });

  it("sizes a value by walking it, generously", () => {
    expect(sizeOf("abcd")).toBe(24);
    expect(sizeOf({ a: [1, 2] })).toBeGreaterThan(sizeOf({}));
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    expect(Number.isFinite(sizeOf(loop))).toBe(true);
  });
});

describe("which tables a call touches", () => {
  it("a read counts every relation named in include, where and _count", () => {
    const t = tablesRead("user", { include: { role: true }, where: { notifications: { some: { readAt: null } } }, select: { _count: { select: { sessions: true } } } });
    expect([...t]).toEqual(expect.arrayContaining(["User", "Role", "Notification", "Session"]));
  });

  it("a delete counts every table that points at the deleted one, through others too", () => {
    const t = tablesWritten("User", "delete", { where: { id: "x" } });
    expect([...t]).toEqual(expect.arrayContaining(["User", "Session", "Notification"]));
    expect(tablesWritten("Room", "update", { where: { id: "x" }, data: { name: "R" } })).toEqual(new Set(["Room"]));
  });

  it("only a plain SELECT is a raw read; WITH and writes are not", () => {
    expect(rawOnlyReads(["SELECT 1"])).toBe(true);
    expect(rawOnlyReads({ strings: ["  select * from x where id = ", ""] })).toBe(true);
    expect(rawOnlyReads(["WITH a AS (SELECT 1) UPDATE x SET y = 1"])).toBe(false);
    expect(rawOnlyReads({ sql: "DELETE FROM x" })).toBe(false);
  });
});

describe("through the real database", () => {
  beforeEach(async () => { await resetDomain(); await prisma.room.deleteMany(); clearCache(); });

  const rooms = () => cached("test:rooms", () => prisma.room.findMany({ orderBy: { name: "asc" } }));

  it("files a load under the tables it read and clears it on a write", async () => {
    await prisma.room.create({ data: { name: "Room 1", type: "CLASSROOM" } });
    expect((await rooms()).map((r) => r.name)).toEqual(["Room 1"]);
    expect(_store.entries().find((e) => e.key === "test:rooms")?.tags).toEqual(["Room"]);
    await prisma.room.create({ data: { name: "Room 2", type: "CLASSROOM" } });
    expect(_store.has("test:rooms")).toBe(false);
    expect((await rooms()).map((r) => r.name)).toEqual(["Room 1", "Room 2"]);
  });

  it("gives back frozen values, so a caller cannot change what others read", async () => {
    await prisma.room.create({ data: { name: "Room 1", type: "CLASSROOM" } });
    const list = await rooms();
    expect(Object.isFrozen(list) && Object.isFrozen(list[0])).toBe(true);
  });

  it("does not keep a load that a write overlapped, but still answers it", async () => {
    const value = await cached("test:overlap", async () => {
      const before = await prisma.room.findMany();
      await prisma.room.create({ data: { name: "Room 9", type: "CLASSROOM" } });
      return before;
    });
    expect(value).toEqual([]);
    expect(_store.has("test:overlap")).toBe(false);
    expect(cacheStats().skippedStale).toBeGreaterThan(0);
  });

  it("keeps no empty answers and no load that read no table", async () => {
    await cached("test:none", async () => prisma.room.findUnique({ where: { name: "nope" } }));
    await cached("test:notable", async () => 42);
    expect(_store.has("test:none") || _store.has("test:notable")).toBe(false);
  });

  it("a raw write clears everything", async () => {
    await prisma.room.create({ data: { name: "Room 1", type: "CLASSROOM" } });
    await rooms();
    await prisma.$executeRawUnsafe(`UPDATE "Room" SET capacity = 5`);
    expect(_store.has("test:rooms")).toBe(false);
    expect((await rooms())[0].capacity).toBe(5);
  });

  it("a write seen by noteWrite for a table clears loads built from it", async () => {
    await prisma.room.create({ data: { name: "Room 1", type: "CLASSROOM" } });
    await rooms();
    noteWrite(["Room"]);
    expect(_store.has("test:rooms")).toBe(false);
  });
});

describe("refusals", () => {
  const app = createApp();
  beforeEach(async () => { await resetDomain(); clearCache(); });

  async function office() {
    const role = await prisma.role.findUniqueOrThrow({ where: { key: "registrar" } });
    const u = await createAccount({ username: "office", name: "Office", passwordHash: await hashPassword("office12345"), roleId: role.id, owner: { kind: "STAFF" } }, { id: true });
    return u.id as string;
  }

  it("one person's notifications are never served to another", async () => {
    const dev = await prisma.user.findUniqueOrThrow({ where: { username: "dev" } });
    const other = await office();
    await prisma.notification.create({ data: { userId: dev.id, kind: "x", title: "for dev only" } });
    expect((await notifications.listFor(dev.id)).items.map((n) => n.title)).toEqual(["for dev only"]);
    expect((await notifications.listFor(other)).items).toEqual([]);
    // And a new one shows at once, not after the time limit.
    await prisma.notification.create({ data: { userId: other, kind: "x", title: "for office" } });
    expect((await notifications.listFor(other)).items.map((n) => n.title)).toEqual(["for office"]);
  });

  it("a draft read from the cache is still refused to someone who may not read drafts", async () => {
    const row = await prisma.timetable.create({ data: { name: "Draft", cells: {}, config: {}, createdByName: "dev" } });
    await getTimetableById(prisma, row.id, true); // now cached
    expect(_store.has(`timetables:one:${row.id}`)).toBe(true);
    await expect(getTimetableById(prisma, row.id, false)).rejects.toThrow(/Access denied/);
  });

  it("the cache figures are for the developer only and hold no keys or ids", async () => {
    const otherId = await office();
    await prisma.notification.create({ data: { userId: otherId, kind: "x", title: "secret title" } });
    await notifications.listFor(otherId);
    expect(_store.entries().length).toBeGreaterThan(0);

    expect((await request(app).get("/api/logs/cache")).status).toBe(401);
    const asOffice = await authed(app, "office", "office12345");
    expect((await asOffice.get("/api/logs/cache")).status).toBe(403);

    const dev = await authed(app);
    const res = await dev.get("/api/logs/cache");
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toMatch(/no-store/);
    expect(res.body.on).toBe(true);
    expect(res.body.byArea.notifications.entries).toBeGreaterThan(0);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain(otherId);
    expect(text).not.toContain("secret title");
  });
});

describe("what a key costs", () => {
  beforeEach(() => clearCache());
  it("a long key counts toward the budget, so typed text cannot fill memory for free", async () => {
    await prisma.room.create({ data: { name: "Room K", type: "CLASSROOM" } }).catch(() => undefined);
    const load = () => prisma.room.findMany({ where: { name: "Room K" } });
    await cached("test:short", load);
    await cached(`test:${"k".repeat(5000)}`, load);
    const [short, long] = ["test:short", `test:${"k".repeat(5000)}`].map((k) => _store.entries().find((e) => e.key === k)!.bytes);
    expect(long - short).toBeGreaterThanOrEqual(9_900);
  });
});
