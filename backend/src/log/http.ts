import type { NextFunction, Request, Response } from "express";
import { emit, newId, runRequest, shape, type RequestInfo } from "./logger.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      logId?: string;
    }
  }
}

/** Requests that would only fill the log with the log: the Logs page itself and health pings. */
const QUIET = [/^\/api\/logs(\/|$|\?)/, /^\/health$/];

/**
 * First middleware in the app. Gives every request an id (returned to the
 * caller as `X-Request-Id`, and inside every error body), logs it arriving and
 * leaving, and runs the rest of the request inside its context so every line
 * logged on its behalf — however deep — carries that id and the person.
 */
export function requestLog(req: Request, res: Response, next: NextFunction) {
  const id = newId(6);
  const started = performance.now();
  const url = req.originalUrl || req.url;
  const route = url.split("?")[0];
  const info: RequestInfo = { req: id, method: req.method, path: route, quiet: QUIET.some((q) => q.test(url)) };
  req.logId = id;
  res.setHeader("X-Request-Id", id);

  runRequest(info, () => {
    emit({
      lvl: "debug",
      ev: "http.in",
      msg: `${req.method} ${route}`,
      data: shape({
        query: Object.keys(req.query ?? {}).length ? req.query : undefined,
        ip: req.ip,
        agent: req.get("user-agent")?.slice(0, 120),
        bytes: Number(req.get("content-length")) || 0,
      }),
    });

    let done = false;
    const finish = (closedEarly: boolean) => {
      if (done) return;
      done = true;
      // A live stream only ever ends by the viewer leaving — that is its normal end.
      const aborted = closedEarly && !String(res.getHeader("content-type") ?? "").startsWith("text/event-stream");
      const ms = Math.round((performance.now() - started) * 10) / 10;
      const status = res.statusCode;
      // A browser's OPTIONS pre-check is plumbing, not something a person did.
      const ok = req.method === "OPTIONS" ? "debug" : "info";
      const lvl = aborted ? "warn" : status >= 500 ? "error" : status >= 400 ? "warn" : ok;
      // Re-enter the request's context: 'finish' fires outside it.
      runRequest(info, () => emit({
        lvl,
        ev: "http.out",
        msg: aborted
          ? `${req.method} ${route} — the caller left before the reply (${ms} ms)`
          : `${req.method} ${route} → ${status} in ${ms} ms`,
        status,
        ms,
        data: { bytes: Number(res.get("content-length")) || undefined },
      }));
    };
    res.on("finish", () => finish(false));
    res.on("close", () => finish(!res.writableFinished));
    next();
  });
}
