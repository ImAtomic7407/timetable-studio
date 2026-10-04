import type { NextFunction, Request, Response } from "express";
import { resolveSession, type AuthContext } from "../../services/auth.js";
import { UnauthorizedError, ForbiddenError } from "../../services/errors.js";
import { setRequestUser } from "../../log/logger.js";

/**
 * The one gate in front of the API. `authenticate` turns a bearer token into
 * req.auth (or 401s); `requirePermission` then checks a single capability key
 * against that context (or 403s). Enforcement lives ONLY here — services stay
 * permission-agnostic so they remain callable from tests, scripts and the seed.
 */

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

function bearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header) return null;
  const [scheme, token] = header.split(" ");
  return scheme?.toLowerCase() === "bearer" && token ? token : null;
}

/** Require a valid session. Populates req.auth and calls next(), or forwards an
 * Unauthorized to the error handler. Must call next() itself on success — it is
 * middleware, not a terminal route handler. */
export function authenticate(req: Request, _res: Response, next: NextFunction) {
  const token = bearer(req);
  if (!token) return next(new UnauthorizedError());
  resolveSession(token)
    .then((ctx) => {
      req.auth = ctx;
      // From here on, every log line of this request names the person (and the
      // real account behind it when impersonating).
      setRequestUser({ id: ctx.user.id, username: ctx.user.username, role: ctx.user.role.key }, ctx.session.actorUserId);
      next();
    })
    .catch(next);
}

/** Require a specific capability. Assumes `authenticate` ran first. */
export function requirePermission(key: string) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth) return next(new UnauthorizedError());
    if (!req.auth.permissions.has(key)) return next(new ForbiddenError());
    next();
  };
}

/** Pull the guaranteed auth context inside a handler that runs after authenticate. */
export function requireAuth(req: Request): AuthContext {
  if (!req.auth) throw new UnauthorizedError();
  return req.auth;
}

/**
 * Method-aware gate for a whole router: reads (GET/HEAD) need `readKey`, every
 * other method (POST/PATCH/PUT/DELETE) needs `writeKey`. Lets the setup routers
 * stay untouched — one line at the mount point gates all their routes.
 */
export function gate(readKey: string, writeKey: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = req.method === "GET" || req.method === "HEAD" ? readKey : writeKey;
    return requirePermission(key)(req, res, next);
  };
}

/**
 * Like `gate`, but reads need nothing beyond a valid session. For routers whose
 * contents everyone signed in is meant to see and only one role may change —
 * the rule book, where a teacher should be able to read why a timetable was
 * built the way it was without being able to rewrite the rules.
 */
export function readOpenGate(writeKey: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method === "GET" || req.method === "HEAD") {
      if (!req.auth) return next(new UnauthorizedError());
      return next();
    }
    return requirePermission(writeKey)(req, res, next);
  };
}
