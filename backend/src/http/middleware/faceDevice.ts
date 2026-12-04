import type { NextFunction, Request, Response } from "express";
import { deviceForToken, type FaceDeviceRow } from "../../services/faceDevices.js";
import { UnauthorizedError } from "../../services/errors.js";

/**
 * Face attendance computers (kiosks) carry their own token, not a person's
 * session. Two ways in, kept on different headers so they never clash:
 *
 *   requireDevice       — `Authorization: Bearer <kiosk token>` on the kiosk's
 *                         own routes (sync, sightings), mounted before the
 *                         session check. A person's session token fails here.
 *   requireDeviceHeader — `X-Face-Device: <kiosk token>` alongside a staff
 *                         session while enrolling, so the kiosk used is recorded
 *                         truthfully.
 */

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      faceDevice?: FaceDeviceRow;
    }
  }
}

function attach(token: string | null, req: Request, next: NextFunction) {
  if (!token) return next(new UnauthorizedError("This needs a registered face attendance computer."));
  deviceForToken(token)
    .then((device) => {
      req.faceDevice = device;
      next();
    })
    .catch(next);
}

export function requireDevice(req: Request, _res: Response, next: NextFunction) {
  const [scheme, token] = (req.headers.authorization ?? "").split(" ");
  attach(scheme?.toLowerCase() === "bearer" && token ? token : null, req, next);
}

export function requireDeviceHeader(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers["x-face-device"];
  attach(typeof header === "string" && header.trim() ? header.trim() : null, req, next);
}

export function deviceOf(req: Request): FaceDeviceRow {
  if (!req.faceDevice) throw new UnauthorizedError("This needs a registered face attendance computer.");
  return req.faceDevice;
}
