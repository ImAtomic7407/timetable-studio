/**
 * Boot a throwaway *real* Postgres (no Docker needed), export DATABASE_URL,
 * run whatever command is passed as arguments, then shut the database down.
 *
 *   node scripts/with-embedded-pg.mjs npx prisma migrate dev --name init
 *
 * Used to author migrations and, from vitest, to run the test suite against a
 * genuine Postgres so the tests exercise the true schema (enums, Json, the
 * two double-book unique indexes) rather than a SQLite stand-in.
 */
import EmbeddedPostgres from "embedded-postgres";
import { spawn } from "node:child_process";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

/**
 * Its own port, never the development database's 55432. The tests wipe every
 * table between cases, so attaching to a database someone is working in would
 * destroy their work — and that is exactly what happens when the port is
 * already taken: the throwaway cluster quietly fails to start and every
 * connection lands on whatever is already listening there.
 */
const PORT = Number(process.env.EPG_PORT ?? 55433);

/** Refuse to run when anything already owns the port, for the same reason. */
const portIsFree = (port) => new Promise((resolve) => {
  const probe = net.createConnection({ host: "127.0.0.1", port });
  probe.on("connect", () => { probe.destroy(); resolve(false); });
  probe.on("error", () => resolve(true));
  setTimeout(() => { probe.destroy(); resolve(true); }, 1500);
});
const USER = "timetable";
const PASSWORD = "timetable";
const DB = "college_timetable";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ctt-pg-"));
const pg = new EmbeddedPostgres({
  databaseDir: dir,
  user: USER,
  password: PASSWORD,
  port: PORT,
  persistent: false,
});

const url = `postgresql://${USER}:${PASSWORD}@127.0.0.1:${PORT}/${DB}?schema=public`;

async function main() {
  if (!(await portIsFree(PORT))) {
    throw new Error(
      `Something is already listening on 127.0.0.1:${PORT}, so the throwaway database cannot start.\n` +
      "Refusing to run: the tests empty every table, and they would empty that database instead.\n" +
      "Stop whatever is using the port, or set EPG_PORT to a free one."
    );
  }
  await pg.initialise();
  await pg.start();
  await pg.createDatabase(DB);

  const [cmd, ...args] = process.argv.slice(2);
  if (!cmd) throw new Error("no command given");

  const code = await new Promise((resolve) => {
    const child = spawn(cmd, args, {
      stdio: "inherit",
      env: { ...process.env, DATABASE_URL: url, SHADOW_DATABASE_URL: url.replace(DB, "prisma_shadow") },
    });
    child.on("exit", (c) => resolve(c ?? 1));
  });

  await pg.stop();
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(code);
}

main().catch(async (e) => {
  console.error(e);
  try { await pg.stop(); } catch {}
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(1);
});
