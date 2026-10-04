/**
 * Run the real API server against a throwaway embedded Postgres — no Docker.
 * Postgres and the server share this one process, so the database stays up for
 * the server's whole lifetime and Ctrl-C stops both. Data is EPHEMERAL (reset
 * every run); for a persistent dev database use the Docker Postgres instead
 * (see README). Handy right now because the Docker daemon may not be running.
 */
import EmbeddedPostgres from "embedded-postgres";
import { execSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ctt-dev-"));
const DB_PORT = Number(process.env.EPG_PORT ?? 55432);
const API_PORT = Number(process.env.PORT ?? 4000);
const url = `postgresql://timetable:timetable@127.0.0.1:${DB_PORT}/college_timetable?schema=public`;

// This script exists to run the API for the local app, so the app's dev origin
// is allowed by default. Set CORS_ORIGIN yourself to override.
process.env.CORS_ORIGIN ??= "http://localhost:5180,http://127.0.0.1:5180";

const pg = new EmbeddedPostgres({
  databaseDir: dir, user: "timetable", password: "timetable", port: DB_PORT, persistent: false,
});

// Loud on purpose: running this instead of `dev:local` is what silently
// replaces the real database with an empty one, taking every account and every
// issued QR card with it. The cards then fail to sign anyone in, and nothing on
// screen says why.
console.warn(
  "\n  ⚠  dev:embedded — THROWAWAY DATABASE.\n" +
    "     Teachers, accounts and issued QR cards are wiped when this stops.\n" +
    "     For the system you actually use, run:  npm run dev:local\n",
);

async function main() {
  await pg.initialise();
  await pg.start();
  await pg.createDatabase("college_timetable");
  process.env.DATABASE_URL = url;
  console.log(`Embedded Postgres up on ${DB_PORT} (ephemeral — data resets each run)`);

  // Same reason as dev-local: the generated client must match the schema.
  execSync("npx prisma generate", { stdio: "inherit", env: process.env });
  execSync("npx prisma migrate deploy", { stdio: "inherit", env: process.env });
  execSync("npx prisma db seed", { stdio: "inherit", env: process.env });

  // Import the app only after DATABASE_URL is set — PrismaClient reads it at construction.
  const { createApp } = await import("../src/http/server.js");
  const server = createApp().listen(API_PORT, () =>
    console.log(`college-timetable-backend listening on http://127.0.0.1:${API_PORT}`),
  );

  const shutdown = async () => {
    server.close();
    try { await pg.stop(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch(async (e) => {
  console.error(e);
  try { await pg.stop(); } catch {}
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(1);
});
