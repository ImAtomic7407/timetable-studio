import { Router, type Request } from "express";
import { STUDENT_ROLE_KEY } from "../../auth/permissions.js";
import { ForbiddenError, NotFoundError } from "../../services/errors.js";
import { versionFor, type PackKind } from "../../services/pack.js";
import { traced } from "../../log/trace.js";
import { h } from "../util.js";
import { requireAuth } from "../middleware/auth.js";
import * as packService from "../../services/pack.js";

// Everything in a pack is one person's own record, and thumbnails are personal: no reply goes into the log.
const svc = traced("pack", packService, { secretResults: ["packPart", "packIndex", "packPhotos"] });

/**
 * Mounted at /api/pack, after sign-in and before the students' fence (a student's
 * phone reads its own pack here). Only a student's or a teacher's own sign-in has
 * one: any other account gets "no such route". A "view as" session has none either,
 * so someone looking in never carries a person's pack away.
 */
export const packRouter = Router();

function kindOf(req: Request): PackKind {
  const { user, session } = requireAuth(req);
  if (session.actorUserId) throw new ForbiddenError("A pack is made for the person's own sign-in only");
  if (user.role.key === STUDENT_ROLE_KEY) return "student";
  if (user.kind === "TEACHER") return "teacher";
  throw new NotFoundError("Route", "/api/pack");
}

packRouter.use((_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});

packRouter.get("/", h(async (req, res) => {
  const kind = kindOf(req);
  res.json(await svc.packIndex(requireAuth(req).user.id, kind));
}));

/** `?ids=a,b,…` (20 at most), teachers only: small photos of students on their class lists. */
packRouter.get("/photos", h(async (req, res) => {
  if (kindOf(req) !== "teacher") throw new NotFoundError("Route", "/api/pack/photos");
  const ids = typeof req.query.ids === "string" ? req.query.ids.split(",").map((s) => s.trim().slice(0, 100)) : [];
  res.json(await svc.packPhotos(requireAuth(req).user.id, ids.slice(0, 200)));
}));

packRouter.get("/:part", h(async (req, res) => {
  const kind = kindOf(req);
  const userId = requireAuth(req).user.id;
  const body = await svc.packPart(userId, kind, String(req.params.part));
  const version = versionFor(userId, body);
  res.set("ETag", `"${version}"`);
  const sent = String(req.headers["if-none-match"] ?? "").split(",").map((t) => t.trim().replace(/^W\//, "").replace(/"/g, ""));
  if (sent.includes(version)) return res.status(304).end();
  res.json(body);
}));
