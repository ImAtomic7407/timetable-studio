import { BOOT_ID, LOG_DIR, flushSync, log } from "./logger.js";

/**
 * The server's own life in the log: start, stop, crash. Shared by `npm start`
 * (src/index.ts) and `npm run dev:local`, so both leave the same trail.
 */

/** A crash is logged and written to disk synchronously before the process ends. */
export function installCrashLog(onCrash?: () => void) {
  process.on("uncaughtException", (err) => {
    log.error("app.crash", "The server crashed on an uncaught error", err);
    flushSync();
    onCrash?.();
    process.exit(1);
  });
  process.on("unhandledRejection", (reason) => {
    log.error("app.unhandled_rejection", "A promise failed and nothing handled it", reason);
  });
}

export function logServerStart(port: number, secure = false) {
  log.info("app.start", `Server listening on ${secure ? "https" : "http"}://127.0.0.1:${port}`, {
    port, secure, pid: process.pid, node: process.version, boot: BOOT_ID, logDir: LOG_DIR,
  });
}

export function logServerStop(reason: string) {
  log.info("app.stop", `Server stopping (${reason})`);
  flushSync();
}
