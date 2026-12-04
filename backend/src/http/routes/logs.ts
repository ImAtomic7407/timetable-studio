import { Router } from "express";
import { cacheStats } from "../../cache/index.js";
import { BOOT_ID, readDay, recent, subscribe, type LogEntry } from "../../log/logger.js";

/**
 * The system log, for the developer's Logs page. Mounted behind `logs.read`.
 *
 *   GET /api/logs                      recent entries (this server run), oldest first
 *       ?after=<seq>&limit=<n>         only entries newer than `after`
 *       ?req=<id>                      one request, whole — searched in memory, then today's and yesterday's files
 *       ?day=YYYY-MM-DD                a past day from its file (newest `limit` entries)
 *   GET /api/logs/stream?after=<seq>   the same entries live, as server-sent events
 *
 * The page's own requests are kept out of the log (see http.ts), so watching it
 * doesn't fill it.
 */
export const logsRouter = Router();

const clamp = (v: unknown, lo: number, hi: number, dflt: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(Math.max(Math.floor(n), lo), hi) : dflt;
};

const dayBefore = (iso: string) => new Date(Date.parse(iso) - 86_400_000).toISOString().slice(0, 10);

logsRouter.get("/", (req, res) => {
  const limit = clamp(req.query.limit, 1, 5000, 1000);
  const reqId = typeof req.query.req === "string" ? req.query.req.trim() : "";
  const day = typeof req.query.day === "string" ? req.query.day : "";

  if (reqId) {
    let entries = recent(0).filter((e) => e.req === reqId);
    if (!entries.length) {
      const today = new Date().toISOString().slice(0, 10);
      entries = [...readDay(dayBefore(today)), ...readDay(today)].filter((e) => e.req === reqId);
    }
    res.json({ boot: BOOT_ID, entries });
    return;
  }
  if (day) {
    const all = readDay(day);
    res.json({ boot: BOOT_ID, entries: all.slice(-limit), total: all.length });
    return;
  }
  res.json({ boot: BOOT_ID, entries: recent(clamp(req.query.after, 0, Number.MAX_SAFE_INTEGER, 0), limit) });
});

/** The read cache's counts (developer only, like the rest of the log): never keys or values. */
logsRouter.get("/cache", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json(cacheStats());
});

logsRouter.get("/stream", (req, res) => {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  const send = (e: LogEntry) => res.write(`id: ${e.seq}\ndata: ${JSON.stringify(e)}\n\n`);

  // Say which server run this is, so the page can tell a restart (seq starts again) from a gap.
  res.write(`event: hello\ndata: ${JSON.stringify({ boot: BOOT_ID })}\n\n`);
  const after = clamp(req.query.after, 0, Number.MAX_SAFE_INTEGER, 0);
  for (const e of recent(after, 2000)) send(e);

  const stop = subscribe(send);
  const beat = setInterval(() => res.write(": still here\n\n"), 20_000);
  req.on("close", () => {
    stop();
    clearInterval(beat);
  });
});
