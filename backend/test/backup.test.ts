import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { resetDomain, authed, prisma } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { backup, pgTool, restore, tableCounts, verifyBackup } from "../src/ops/backup.js";

/**
 * Round trip on the throwaway test Postgres: back up the test database and a
 * materials folder, restore into a second, empty database, and compare.
 * Needs pg_dump/pg_restore 18 (PG_BIN, PATH or Homebrew); skipped without them.
 */
const tools = Boolean(pgTool("pg_dump") && pgTool("pg_restore"));
const app = createApp();
const srcUrl = process.env.DATABASE_URL!;
const RESTORE_DB = "restore_check";
const restoreUrl = (() => { const u = new URL(srcUrl); u.pathname = `/${RESTORE_DB}`; return u.toString(); })();

let work: string;
let backups: string;
let materials: string;
let restoredMaterials: string;

beforeAll(async () => {
  work = mkdtempSync(path.join(tmpdir(), "backup-test-"));
  backups = path.join(work, "backups");
  materials = path.join(work, "materials");
  restoredMaterials = path.join(work, "restored-materials");
  if (tools) {
    await prisma.$executeRawUnsafe(`drop database if exists ${RESTORE_DB}`);
    await prisma.$executeRawUnsafe(`create database ${RESTORE_DB}`);
  }
});
afterAll(async () => {
  rmSync(work, { recursive: true, force: true });
  if (tools) await prisma.$executeRawUnsafe(`drop database if exists ${RESTORE_DB} with (force)`);
});
beforeEach(async () => {
  await resetDomain();
  await authed(app); // a signed-in dev: users, roles and a session in the tables
  for (const d of [backups, materials, restoredMaterials]) rmSync(d, { recursive: true, force: true });
  mkdirSync(materials, { recursive: true });
  writeFileSync(path.join(materials, "m1.v1"), "%PDF-1.4 notes");
  mkdirSync(path.join(materials, "sub"));
  writeFileSync(path.join(materials, "sub", "m2.v1"), "more notes");
});

describe.skipIf(!tools)("backup and restore", () => {
  it("restores every row and every material file into an empty database", async () => {
    const before = await tableCounts(srcUrl);
    expect(before.User).toBeGreaterThan(0);
    const { folder, manifest } = await backup({ url: srcUrl, backupDir: backups, materials });
    expect(manifest.tables).toEqual(before);
    expect(Object.keys(manifest.files).sort()).toEqual(["database.dump", "materials/m1.v1", "materials/sub/m2.v1"]);
    expect(await verifyBackup(folder)).toEqual([]);

    const res = await restore({ folder, url: restoreUrl, materials: restoredMaterials, replace: true });
    expect(res.materials).toBe(2);
    expect(await tableCounts(restoreUrl)).toEqual(before);
    expect(readFileSync(path.join(restoredMaterials, "sub", "m2.v1"), "utf8")).toBe("more notes");
  });

  it("keeps the backup readable only by its owner", async () => {
    const { folder } = await backup({ url: srcUrl, backupDir: backups, materials });
    expect(statSync(folder).mode & 0o777).toBe(0o700);
    expect(statSync(path.join(folder, "database.dump")).mode & 0o777).toBe(0o600);
    expect(statSync(path.join(folder, "manifest.json")).mode & 0o777).toBe(0o600);
    // No half-made folder is left behind.
    expect(readdirSync(backups).filter((n) => n.startsWith(".partial-"))).toEqual([]);
  });

  it("refuses a dump changed after the backup, and restores nothing", async () => {
    const { folder } = await backup({ url: srcUrl, backupDir: backups, materials });
    await restore({ folder, url: restoreUrl, materials: restoredMaterials, replace: true });
    const usersBefore = (await tableCounts(restoreUrl)).User;
    appendFileSync(path.join(folder, "database.dump"), "x");
    await expect(restore({ folder, url: restoreUrl, materials: restoredMaterials, replace: true })).rejects.toThrow(/failed its checks/);
    expect((await tableCounts(restoreUrl)).User).toBe(usersBefore);
  });

  it("refuses a backup with a file slipped into it", async () => {
    const { folder } = await backup({ url: srcUrl, backupDir: backups, materials });
    writeFileSync(path.join(folder, "materials", "extra.v1"), "planted");
    expect(await verifyBackup(folder)).toContain("materials/extra.v1: not part of the backup");
    await expect(restore({ folder, url: restoreUrl, materials: restoredMaterials, replace: true })).rejects.toThrow(/failed its checks/);
  });

  it("refuses to overwrite a database that already holds data unless told to", async () => {
    const { folder } = await backup({ url: srcUrl, backupDir: backups, materials });
    await expect(restore({ folder, url: srcUrl, materials: restoredMaterials })).rejects.toThrow(/already holds data/);
    expect((await tableCounts(srcUrl)).User).toBeGreaterThan(0);
  });

  it("refuses to overwrite a materials folder that is not empty unless told to", async () => {
    const { folder } = await backup({ url: srcUrl, backupDir: backups, materials });
    await prisma.$executeRawUnsafe(`drop database if exists ${RESTORE_DB} with (force)`);
    await prisma.$executeRawUnsafe(`create database ${RESTORE_DB}`);
    await expect(restore({ folder, url: restoreUrl, materials })).rejects.toThrow(/not empty/);
    expect(readFileSync(path.join(materials, "m1.v1"), "utf8")).toBe("%PDF-1.4 notes");
  });

  it("keeps only the newest backups it made, and never touches other folders", async () => {
    mkdirSync(backups, { recursive: true });
    mkdirSync(path.join(backups, "my-own-notes"));
    const at = (s: number) => new Date(2026, 10, 19, 10, 0, s);
    for (const s of [1, 2, 3]) await backup({ url: srcUrl, backupDir: backups, materials, keep: 2, now: at(s) });
    const left = readdirSync(backups).sort();
    expect(left).toEqual(["2026-11-19_10-00-02", "2026-11-19_10-00-03", "my-own-notes"]);
  });
});
