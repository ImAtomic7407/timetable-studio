/**
 * The local system, kept between runs.
 *
 * Same idea as `dev:embedded`, with one difference that matters: the database
 * lives in `backend/.pgdata` instead of a temp folder, so accounts, issued QR
 * credentials and everything else are still there tomorrow. This is the one to
 * run while actually using the app; `dev:embedded` stays the throwaway.
 *
 *   npm run dev:local
 */
import EmbeddedPostgres from "embedded-postgres";
import { execSync } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(process.env.PGDATA_DIR ?? path.join(here, "..", ".pgdata"));
const DB_PORT = Number(process.env.EPG_PORT ?? 55432);
const API_PORT = Number(process.env.PORT ?? 4000);
const url = `postgresql://timetable:timetable@127.0.0.1:${DB_PORT}/college_timetable?schema=public`;

// This script exists to run the API for the local app, so the app's dev origin
// is allowed by default. Set CORS_ORIGIN yourself to override.
process.env.CORS_ORIGIN ??= "http://localhost:5180,http://127.0.0.1:5180";

const fresh = !fs.existsSync(dataDir);
const pg = new EmbeddedPostgres({
  databaseDir: dataDir, user: "timetable", password: "timetable", port: DB_PORT, persistent: true,
});

async function main() {
  if (fresh) {
    console.log(`Creating a database in ${dataDir} (first run)`);
    await pg.initialise();
  }
  await pg.start();
  if (fresh) await pg.createDatabase("college_timetable");
  process.env.DATABASE_URL = url;
  console.log(`Postgres up on ${DB_PORT} — data kept in ${path.relative(process.cwd(), dataDir)}`);

  // Generate first. The client in node_modules is what the code actually calls,
  // and it does not update itself when the schema gains a table: pulling in a
  // branch that added one leaves `prisma.<newTable>` undefined, so every route
  // touching it dies with "Cannot read properties of undefined". Regenerating
  // on every start costs a moment and makes that impossible.
  execSync("npx prisma generate", { stdio: "inherit", env: process.env });

  // Both are safe to re-run: migrate deploy applies what is missing, and the
  // seed skips the bootstrap admin once any user exists.
  execSync("npx prisma migrate deploy", { stdio: "inherit", env: process.env });
  execSync("npx prisma db seed", { stdio: "inherit", env: process.env });
  execSync("npx tsx scripts/import-cs-school.mts", { stdio: "inherit", env: process.env });

  // Import the app only after DATABASE_URL is set — PrismaClient reads it at construction.
  const { createApp } = await import("../src/http/server.js");
  const { log } = await import("../src/log/logger.js");
  // Google Drive button: only the three GOOGLE_DRIVE_* lines of backend/.env are read.
  const { driveSettingsFrom } = await import("../src/http/routes/drive.js");
  const envFile = path.join(here, "..", ".env");
  if (fs.existsSync(envFile)) {
    for (const [k, v] of Object.entries(driveSettingsFrom(fs.readFileSync(envFile, "utf8")))) process.env[k] ??= v;
  }
  // The class catalogue (stream, year, letter) students are placed in follows the published timetable.
  const { syncCatalog } = await import("../src/services/classCatalog.js");
  await syncCatalog();
  const { startIdempotentCleanup } = await import("../src/http/middleware/idempotent.js");
  startIdempotentCleanup();
  const { ensureBirthDateRequest } = await import("../src/services/fieldRequests.js");
  await ensureBirthDateRequest();
  const { installCrashLog, logServerStart, logServerStop } = await import("../src/log/process.js");
  installCrashLog(() => { void pg.stop().catch(() => undefined); });
  // https when TLS_CERT/TLS_KEY are set (see src/http/listen.ts), else plain http as before.
  const { startServer } = await import("../src/http/listen.js");
  const server = startServer(createApp(), API_PORT, (secure) => {
    logServerStart(API_PORT, secure);
    console.log(`DATABASE_URL for the card scripts:\n  ${url}`);
  });
  const { attachLive } = await import("../src/http/live.js");
  attachLive(server);

  // Say out loud what this database actually holds. A printed QR card is only
  // as good as the row behind it, and the failure mode — a card that scans
  // perfectly and is then refused — looks like a broken reader, not empty data.
  const { prisma } = await import("../src/db/client.js");
  const [teachers, users, activeCards] = await Promise.all([
    prisma.teacher.count(),
    prisma.user.count({ where: { isActive: true } }),
    prisma.qrCredential.count({ where: { revokedAt: null } }),
  ]);
  console.log(`  ${teachers} teachers · ${users} accounts · ${activeCards} live QR cards`);
  if (teachers === 0 || users <= 1) {
    log.warn("app.empty_database", "This database is empty. Import teachers, then: npm run users:provision");
  } else {
    // Cards already printed are the ones people actually carry, so check those
    // against the live rows too — not just the count.
    const { cardHealth, cardHealthWarnings } = await import("./lib/cardHealth.mjs");
    const health = await cardHealth(prisma, path.join(process.cwd(), "qr-cards"));
    for (const line of cardHealthWarnings(health)) log.warn("app.card_health", line);
  }

  let stopping = false;
  const shutdown = async () => {
    if (stopping) return; // npm passes the signal on too — one stop is enough
    stopping = true;
    logServerStop("stopped from the terminal");
    server.close();
    try { await pg.stop(); } catch { /* already down */ }
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch(async (e) => {
  console.error(e);
  try { await pg.stop(); } catch { /* never started */ }
  process.exit(1);
});
