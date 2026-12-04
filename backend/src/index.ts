/** Load backend/.env (Node 21+) so DATABASE_URL is set for the docker Postgres.
 * First, before anything reads the environment — the log reads LOG_DIR as it
 * loads, which is why the rest is imported only after this. */
try {
  process.loadEnvFile();
} catch {
  // no .env — rely on an already-exported DATABASE_URL
}

const PORT = Number(process.env.PORT ?? 4000);

async function main() {
  const { log, flushSync } = await import("./log/logger.js");
  const { installCrashLog, logServerStart, logServerStop } = await import("./log/process.js");
  installCrashLog();
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      logServerStop(signal);
      process.exit(0);
    });
  }

  try {
    const { createApp } = await import("./http/server.js");
    const { prisma } = await import("./db/client.js");
    // Fail fast with a clear message if the database isn't reachable.
    await prisma.$queryRaw`SELECT 1`;
    // Take faces of teachers who left (or whose account is off) off the kiosks; again every 6 hours.
    const { startFaceSweeps } = await import("./services/face.js");
    const stopSweeps = startFaceSweeps();
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, stopSweeps);
    // Changes older than 30 days can no longer be undone: their kept copies go, now and every 6 hours.
    const { startHistorySweeps } = await import("./services/history.js");
    const stopHistory = startHistorySweeps();
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, stopHistory);
    // Files nobody put on a post go after a day, files taken off one after 30 days: now and hourly.
    const { startFileSweeps } = await import("./services/uploads.js");
    const stopFiles = startFileSweeps();
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, stopFiles);
    // Answers kept for resent writes go after 7 days: now and daily.
    const { startIdempotentCleanup } = await import("./http/middleware/idempotent.js");
    startIdempotentCleanup();
    const { syncCatalog } = await import("./services/classCatalog.js");
    await syncCatalog();
    // Every student must give a date of birth: the standing request is made if it is missing.
    const { ensureBirthDateRequest } = await import("./services/fieldRequests.js");
    await ensureBirthDateRequest();
    const { attachLive } = await import("./http/live.js");
    const { startServer } = await import("./http/listen.js");
    attachLive(startServer(createApp(), PORT, (secure) => logServerStart(PORT, secure)));
  } catch (e) {
    log.error("app.start_failed", "The server could not start", e);
    flushSync();
    // eslint-disable-next-line no-console
    console.error("Is Postgres running and DATABASE_URL set? See backend/README.md.");
    process.exit(1);
  }
}

void main();
