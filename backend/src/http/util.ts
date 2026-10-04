import type { NextFunction, Request, Response } from "express";
import { ZodError, type ZodType } from "zod";
import { ServiceError, ValidationError } from "../services/errors.js";
import { log } from "../log/logger.js";

/** Forward rejected promises to Express's error handler instead of hanging. */
export function h(fn: (req: Request, res: Response) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res).catch(next);
  };
}

/** Validate a request body against a zod schema, or throw a 422 the handler maps. */
export function body<T>(schema: ZodType<T>, req: Request): T {
  const result = schema.safeParse(req.body);
  if (!result.success) {
    const first = result.error.issues[0];
    const path = first.path.join(".") || "body";
    throw new ValidationError(`${path}: ${first.message}`);
  }
  return result.data;
}

/**
 * The single place HTTP status is decided from a thrown error. Every error body
 * carries `requestId`: quote it and the whole request can be found in the log.
 * Refusals (4xx) were already logged as warnings by the function that refused;
 * anything unexpected is logged here as an error, with its stack.
 */
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  const requestId = req.logId;
  if (err instanceof ServiceError) {
    const details = err.details === undefined ? {} : { details: err.details };
    res.status(err.status).json({ error: { code: err.code, message: err.message, ...details, requestId } });
    return;
  }
  if (err instanceof ZodError) {
    res.status(422).json({ error: { code: "validation_failed", message: err.issues[0]?.message ?? "invalid input", requestId } });
    return;
  }
  // express.json() refusing a body: the caller's mistake, not a crash.
  const parse = err as { type?: string; status?: number } | null;
  if (parse?.type === "entity.parse.failed" || parse?.type === "entity.too.large") {
    log.warn("http.bad_body", `Request body refused: ${parse.type === "entity.too.large" ? "too large" : "not valid JSON"}`);
    res.status(parse.status ?? 400).json({ error: { code: "bad_request", message: "The request body could not be read", requestId } });
    return;
  }
  log.error("http.unhandled", `Unhandled error on ${req.method} ${req.originalUrl.split("?")[0]}`, err);
  res.status(500).json({ error: { code: "internal", message: "Something went wrong", requestId } });
}
