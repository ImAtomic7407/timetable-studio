import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { prisma } from "./helpers.js";

/**
 * The migration that moves each piece of study material's one file into the new
 * StoredFile + MaterialFile tables. Run for real: a database of its own is given
 * the old shape of Material (only the tables the migration touches), then the
 * migration file itself, then checked.
 */
const MIGRATION = path.join(import.meta.dirname, "..", "prisma", "migrations", "20261125090000_stored_files", "migration.sql");
const DB = "stored_files_check";
const url = (() => { const u = new URL(process.env.DATABASE_URL!); u.pathname = `/${DB}`; return u.toString(); })();

const OLD_SHAPE = `
  CREATE TABLE "User" ("id" TEXT PRIMARY KEY);
  CREATE TABLE "Homework" ("id" TEXT PRIMARY KEY);
  CREATE TABLE "Material" (
    "id" TEXT PRIMARY KEY,
    "ownerUserId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
    "title" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "storedName" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
  );
  INSERT INTO "User" VALUES ('u1');
  INSERT INTO "Material" VALUES
    ('m1', 'u1', 'Pointers', '', 'Week 3.PDF', 'application/pdf', 1234, 'm1.v3', 3, '2026-10-01 09:00:00', '2026-10-05 09:00:00'),
    ('m2', 'u1', 'Board', 'Read it', 'board.jpeg', 'image/jpeg', 99, 'm2.v1', 1, '2026-10-02 10:00:00', '2026-10-02 10:00:00');
`;

let db: pg.Client;

beforeAll(async () => {
  await prisma.$executeRawUnsafe(`drop database if exists ${DB} with (force)`);
  await prisma.$executeRawUnsafe(`create database ${DB}`);
  db = new pg.Client({ connectionString: url });
  await db.connect();
  await db.query(OLD_SHAPE);
  await db.query(readFileSync(MIGRATION, "utf8"));
});
afterAll(async () => {
  await db?.end();
  await prisma.$executeRawUnsafe(`drop database if exists ${DB} with (force)`);
});

describe("moving each material's file into the new file tables", () => {
  it("makes one stored file per material, keeping the bytes' name on disk", async () => {
    const { rows } = await db.query(`SELECT * FROM "StoredFile" ORDER BY "id"`);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      id: "mf_m1", ownerUserId: "u1", fileName: "Week 3.PDF", mimeType: "application/pdf", kind: "pdf",
      sizeBytes: 1234, storedName: "m1.v3", sha256: "", previewName: null, removedAt: null,
    });
    expect(rows[0].attachedAt.toISOString()).toBe(rows[0].createdAt.toISOString());
    expect(rows[1]).toMatchObject({ id: "mf_m2", kind: "jpeg", storedName: "m2.v1" });
  });

  it("puts that file on its material as the first file, with no caption", async () => {
    const { rows } = await db.query(`SELECT * FROM "MaterialFile" ORDER BY "materialId"`);
    expect(rows).toEqual([
      { materialId: "m1", fileId: "mf_m1", caption: "", position: 0 },
      { materialId: "m2", fileId: "mf_m2", caption: "", position: 0 },
    ]);
  });

  it("takes the file columns off Material and keeps everything else", async () => {
    const { rows } = await db.query(`SELECT * FROM "Material" ORDER BY "id"`);
    expect(Object.keys(rows[0]).sort()).toEqual(["createdAt", "id", "note", "ownerUserId", "title", "updatedAt"]);
    expect(rows.map((r) => r.title)).toEqual(["Pointers", "Board"]);
  });

  it("will not delete a file that is still on a material", async () => {
    await expect(db.query(`DELETE FROM "StoredFile" WHERE "id" = 'mf_m1'`)).rejects.toThrow(/foreign key/);
  });
});
