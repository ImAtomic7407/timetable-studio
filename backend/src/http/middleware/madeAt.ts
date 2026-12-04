import type { NextFunction, Request, Response } from "express";
import { ServiceError } from "../../services/errors.js";

/**
 * When a write was really made, for a write the phone kept while it could not
 * reach the server and sends later (docs/superpowers/specs/2026-11-20-offline-app-design.md, section 8).
 *
 * The phone sends `X-Made-At` (its clock when the person did it) and `X-Sent-At`
 * (its clock when it sends). The difference between the server's clock and
 * `X-Sent-At` is how wrong the phone's clock is right now, so the time made is
 * corrected by it: made + (server now - sent). A phone 3 hours fast is judged on
 * the right time. A time more than a minute ahead of the server's own clock is refused.
 */
export const FUTURE_SLACK_MS = 60_000;

const stamp = (raw: string | undefined): number | null => {
  if (!raw || raw.length > 40) return null;
  const t = Date.parse(raw);
  return Number.isFinite(t) ? t : null;
};

export function madeAt(req: Request, res: Response, next: NextFunction) {
  const made = req.get("x-made-at");
  if (!made) return next();
  const madeMs = stamp(made);
  const sentMs = stamp(req.get("x-sent-at"));
  if (madeMs === null || sentMs === null) {
    return next(new ServiceError("The time this was made could not be read", 422, "bad_made_at"));
  }
  const now = Date.now();
  const corrected = madeMs + (now - sentMs);
  if (!Number.isFinite(corrected) || corrected > now + FUTURE_SLACK_MS) {
    return next(new ServiceError("This was dated in the future, so it was not applied", 422, "made_in_future"));
  }
  res.locals.madeAt = new Date(corrected);
  next();
}

/** The corrected time the person made this write, when the phone sent it later; otherwise undefined (it is happening now). */
export const madeAtOf = (res: Response): Date | undefined => res.locals.madeAt as Date | undefined;
