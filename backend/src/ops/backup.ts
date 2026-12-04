/**
 * Backups of the whole system: the database (pg_dump, custom format) plus the
 * uploaded material files, which live on disk (MATERIAL_DIR), not in the database.
 *
 * One backup = one folder `YYYY-MM-DD_HH-MM-SS/` holding
 *   database.dump   pg_dump --format=custom
 *   materials/      a copy of MATERIAL_DIR
 *   manifest.json   when, row count of every table, sha256 of every file
 *
 * Folders are 0700 and files 0600: a backup holds student phone numbers, photos
 * and password hashes. The QR and face keys are NOT included on purpose — a
 * stolen backup must not also carry the keys that make cards and faces work.
 * Keep the keys apart (docs/LAUNCH-CHECKLIST.md).
 *
 * Restore checks every sha256 first, refuses a database that already has data
 * unless told to replace it, and checks the row counts against the manifest after.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { chmod, cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const run = promisify(execFile);

export const MANIFEST = "manifest.json";
const NAME = /^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(-\d+)?$/;

export type Manifest = {
  version: 1;
  createdAt: string;
  serverVersion: string;
  tables: Record<string, number>;
  files: Record<string, string>; // relative path -> sha256
};

/** Where pg_dump / pg_restore live: PG_BIN, then PATH, then the usual Homebrew place. */
export function pgTool(name: "pg_dump" | "pg_restore"): string | null {
  const dirs = [
    process.env.PG_BIN,
    ...(process.env.PATH ?? "").split(path.delimiter),
    "/opt/homebrew/opt/postgresql@18/bin",
    "/usr/lib/postgresql/18/bin",
  ].filter(Boolean) as string[];
  for (const d of dirs) {
    const p = path.join(d, name);
    if (existsSync(p)) return p;
  }
  return null;
}

function needTool(name: "pg_dump" | "pg_restore"): string {
  const p = pgTool(name);
  if (!p) throw new Error(`${name} was not found. Install PostgreSQL 18 client tools, or set PG_BIN to the folder holding ${name}.`);
  return p;
}

/** The password goes to the tools through PGPASSWORD, never on the command line (where `ps` shows it). */
function connArgs(url: string): { args: string[]; env: NodeJS.ProcessEnv } {
  const u = new URL(url);
  const db = decodeURIComponent(u.pathname.replace(/^\//, ""));
  return {
    args: ["--host", u.hostname, "--port", u.port || "5432", "--username", decodeURIComponent(u.username), "--dbname", db],
    env: { ...process.env, PGPASSWORD: decodeURIComponent(u.password) },
  };
}

/** The pg driver rejects Prisma's `?schema=` parameter, so it is dropped. */
function driverUrl(url: string): string {
  const u = new URL(url);
  u.searchParams.delete("schema");
  return u.toString();
}

type Sql = { query<R>(text: string): Promise<{ rows: R[] }> };

/** A short-lived connection to any database by address (not the app's own DATABASE_URL client). */
async function withClient<T>(url: string, fn: (c: Sql) => Promise<T>): Promise<T> {
  const p = new PrismaClient({ adapter: new PrismaPg({ connectionString: driverUrl(url), connectionTimeoutMillis: 5_000 }) });
  const c: Sql = { query: async <R,>(text: string) => ({ rows: (await p.$queryRawUnsafe(text)) as R[] }) };
  try { return await fn(c); } finally { await p.$disconnect(); }
}

/** Row count of every table in the public schema (Prisma's own bookkeeping included). */
export async function tableCounts(url: string): Promise<Record<string, number>> {
  return withClient(url, async (c) => {
    const { rows } = await c.query<{ tablename: string }>(
      "select tablename from pg_tables where schemaname = 'public' order by tablename",
    );
    const out: Record<string, number> = {};
    for (const { tablename } of rows) {
      const r = await c.query<{ n: string }>(`select count(*)::text as n from "public"."${tablename.replace(/"/g, '""')}"`);
      out[tablename] = Number(r.rows[0].n);
    }
    return out;
  });
}

function sha256(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash("sha256");
    createReadStream(file).on("data", (d) => h.update(d)).on("error", reject).on("end", () => resolve(h.digest("hex")));
  });
}

async function listFiles(root: string, rel = ""): Promise<string[]> {
  const here = path.join(root, rel);
  if (!existsSync(here)) return [];
  const out: string[] = [];
  for (const e of await readdir(here, { withFileTypes: true })) {
    const r = path.join(rel, e.name);
    if (e.isDirectory()) out.push(...(await listFiles(root, r)));
    else if (e.isFile()) out.push(r);
  }
  return out.sort();
}

async function lockDown(root: string) {
  await chmod(root, 0o700);
  for (const e of await readdir(root, { withFileTypes: true })) {
    const p = path.join(root, e.name);
    if (e.isDirectory()) await lockDown(p);
    else await chmod(p, 0o600);
  }
}

export const defaultBackupDir = () =>
  path.resolve(process.env.BACKUP_DIR ?? path.join(os.homedir(), ".timetable-studio", "backups"));
export const materialDir = () =>
  path.resolve(process.env.MATERIAL_DIR ?? path.join(process.cwd(), "data", "materials"));

function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

export type BackupResult = { folder: string; manifest: Manifest; removed: string[] };

/** Take one backup into `backupDir`, then keep only the newest `keep` backups. */
export async function backup(opts: { url: string; backupDir?: string; materials?: string; keep?: number; now?: Date }): Promise<BackupResult> {
  const backupDir = opts.backupDir ?? defaultBackupDir();
  const materials = opts.materials ?? materialDir();
  const keep = opts.keep ?? 14;
  if (!Number.isInteger(keep) || keep < 1) throw new Error("keep must be a whole number of at least 1");

  await mkdir(backupDir, { recursive: true, mode: 0o700 });
  let name = stamp(opts.now);
  for (let i = 2; existsSync(path.join(backupDir, name)); i++) name = `${stamp(opts.now)}-${i}`;
  const folder = path.join(backupDir, name);
  // Built in a hidden folder and renamed at the end, so a half-made backup never looks finished.
  const work = path.join(backupDir, `.partial-${name}`);
  await rm(work, { recursive: true, force: true });
  await mkdir(work, { mode: 0o700 });

  try {
    const { args, env } = connArgs(opts.url);
    const dumpFile = path.join(work, "database.dump");
    await run(needTool("pg_dump"), [...args, "--format=custom", "--no-owner", "--no-privileges", "--file", dumpFile], { env, maxBuffer: 16 * 1024 * 1024 });
    // Cheap proof the dump is readable before calling it a backup.
    await run(needTool("pg_restore"), ["--list", dumpFile], { maxBuffer: 64 * 1024 * 1024 });

    if (existsSync(materials)) await cp(materials, path.join(work, "materials"), { recursive: true });
    else await mkdir(path.join(work, "materials"));

    const files: Record<string, string> = {};
    for (const rel of await listFiles(work)) files[rel.split(path.sep).join("/")] = await sha256(path.join(work, rel));
    const serverVersion = await withClient(opts.url, async (c) => (await c.query<{ v: string }>("show server_version")).rows[0].v);
    const manifest: Manifest = { version: 1, createdAt: new Date().toISOString(), serverVersion, tables: await tableCounts(opts.url), files };
    await writeFile(path.join(work, MANIFEST), JSON.stringify(manifest, null, 2));
    await lockDown(work);
    await rename(work, folder);

    const removed = await prune(backupDir, keep);
    return { folder, manifest, removed };
  } catch (e) {
    await rm(work, { recursive: true, force: true });
    throw e;
  }
}

/** Delete all but the newest `keep` finished backups. Only folders this tool made are touched. */
async function prune(backupDir: string, keep: number): Promise<string[]> {
  const ours: string[] = [];
  for (const e of await readdir(backupDir, { withFileTypes: true })) {
    if (e.isDirectory() && NAME.test(e.name) && existsSync(path.join(backupDir, e.name, MANIFEST))) ours.push(e.name);
  }
  ours.sort();
  const old = ours.slice(0, Math.max(0, ours.length - keep));
  for (const n of old) await rm(path.join(backupDir, n), { recursive: true, force: true });
  return old;
}

export async function readManifest(folder: string): Promise<Manifest> {
  const m = JSON.parse(await readFile(path.join(folder, MANIFEST), "utf8")) as Manifest;
  if (m.version !== 1 || !m.files || !m.tables) throw new Error("This folder's manifest.json is not one this tool wrote.");
  return m;
}

/** Every file listed must be there and unchanged, and no file may be extra. Returns the problems found. */
export async function verifyBackup(folder: string): Promise<string[]> {
  const m = await readManifest(folder);
  const problems: string[] = [];
  const present = new Set((await listFiles(folder)).map((r) => r.split(path.sep).join("/")).filter((r) => r !== MANIFEST));
  for (const [rel, want] of Object.entries(m.files)) {
    if (rel.includes("..") || path.isAbsolute(rel)) { problems.push(`${rel}: not a path inside the backup`); continue; }
    if (!present.has(rel)) { problems.push(`${rel}: missing`); continue; }
    present.delete(rel);
    if ((await sha256(path.join(folder, rel))) !== want) problems.push(`${rel}: changed since the backup was made`);
  }
  for (const rel of present) problems.push(`${rel}: not part of the backup`);
  if (!m.files["database.dump"]) problems.push("database.dump: not listed");
  return problems;
}

export type RestoreResult = { tables: number; rows: number; materials: number };

/**
 * Put a backup back into the database at `url` and the materials into `materials`.
 * Refuses when the backup fails its checks, and when the database or the materials
 * folder already holds anything — unless `replace` is true.
 */
export async function restore(opts: { folder: string; url: string; materials?: string; replace?: boolean }): Promise<RestoreResult> {
  const materials = opts.materials ?? materialDir();
  const problems = await verifyBackup(opts.folder);
  if (problems.length) throw new Error(`The backup failed its checks, so nothing was restored:\n  ${problems.join("\n  ")}`);
  const m = await readManifest(opts.folder);

  if (!opts.replace) {
    const now = await tableCounts(opts.url);
    const filled = Object.entries(now).filter(([t, n]) => n > 0 && t !== "_prisma_migrations");
    if (filled.length) throw new Error(`The target database already holds data (${filled.slice(0, 3).map(([t]) => t).join(", ")}…). Pass --replace to overwrite it.`);
    if ((await listFiles(materials)).length) throw new Error(`The materials folder ${materials} is not empty. Pass --replace to overwrite it.`);
  }

  const { args, env } = connArgs(opts.url);
  await withClient(opts.url, async (c) => {
    await c.query("drop schema if exists public cascade");
    await c.query("create schema public");
  });
  await run(needTool("pg_restore"), [...args, "--no-owner", "--no-privileges", "--exit-on-error", "--single-transaction", path.join(opts.folder, "database.dump")], { env, maxBuffer: 16 * 1024 * 1024 });

  const after = await tableCounts(opts.url);
  const wrong = Object.entries(m.tables).filter(([t, n]) => after[t] !== n).map(([t, n]) => `${t}: backup had ${n}, restored ${after[t] ?? "no table"}`);
  if (wrong.length) throw new Error(`The restored row counts do not match the backup:\n  ${wrong.join("\n  ")}`);

  const src = path.join(opts.folder, "materials");
  await rm(materials, { recursive: true, force: true });
  await mkdir(materials, { recursive: true });
  if (existsSync(src)) await cp(src, materials, { recursive: true });
  const restoredFiles = (await listFiles(materials)).length;

  return {
    tables: Object.keys(m.tables).length,
    rows: Object.values(m.tables).reduce((a, b) => a + b, 0),
    materials: restoredFiles,
  };
}

/** Newest finished backup in a folder, or null. */
export async function latestBackup(backupDir = defaultBackupDir()): Promise<string | null> {
  if (!existsSync(backupDir)) return null;
  const names = (await readdir(backupDir)).filter((n) => NAME.test(n)).sort();
  for (let i = names.length - 1; i >= 0; i--) {
    const f = path.join(backupDir, names[i]);
    if ((await stat(f)).isDirectory() && existsSync(path.join(f, MANIFEST))) return f;
  }
  return null;
}
