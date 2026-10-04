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
    const { syncTeacherAccounts } = await import("./services/teacherAccounts.js");
    await syncTeacherAccounts();
    const { attachLive } = await import("./http/live.js");
    attachLive(createApp().listen(PORT, () => logServerStart(PORT)));
  } catch (e) {
    log.error("app.start_failed", "The server could not start", e);
    flushSync();
    // eslint-disable-next-line no-console
    console.error("Is Postgres running and DATABASE_URL set? See backend/README.md.");
    process.exit(1);
  }
}

void main();
