import { Router } from "express";
import * as usersService from "../../services/users.js";
import * as qrService from "../../services/qr.js";
import { userCreate, userUpdate } from "../../validation/schemas.js";
import { body, h } from "../util.js";
import { requireAuth } from "../middleware/auth.js";
import { traced } from "../../log/trace.js";

const svc = traced("users", usersService);
const qr = traced("qr", qrService, {
  secretArgs: { qrLogin: [0], normaliseCardCode: [0] },
  secretResults: ["normaliseCardCode"],
});

/**
 * User management. The whole router sits behind `users.manage` (applied at the
 * mount point), so handlers here can assume the caller is allowed. `actor` is
 * threaded into the service purely for the audit trail.
 */
export const usersRouter = Router();

usersRouter.get("/", h(async (_req, res) => res.json(await svc.listUsers())));
usersRouter.get("/:id", h(async (req, res) => res.json(await svc.getUser(String(req.params.id)))));

usersRouter.post("/", h(async (req, res) => {
  const actor = requireAuth(req).session.actorUserId ?? requireAuth(req).user.id;
  res.status(201).json(await svc.createUser(body(userCreate, req), actor));
}));

usersRouter.patch("/:id", h(async (req, res) => {
  const actor = requireAuth(req).user.id;
  res.json(await svc.updateUser(String(req.params.id), body(userUpdate, req), actor));
}));

usersRouter.post("/:id/deactivate", h(async (req, res) => {
  const actor = requireAuth(req).user.id;
  res.json(await svc.deactivateUser(String(req.params.id), actor));
}));

/** Reset to `<username>123` and return it once so the admin can hand it over. */
usersRouter.post("/:id/reset-password", h(async (req, res) => {
  const actor = requireAuth(req).user.id;
  res.json(await svc.resetPassword(String(req.params.id), actor));
}));

usersRouter.get("/:id/qr", h(async (req, res) => {
  res.json(await qr.getQrStatus(String(req.params.id)));
}));

usersRouter.post("/:id/qr", h(async (req, res) => {
  const actor = requireAuth(req).user.id;
  res.json(await qr.issueQr(String(req.params.id), actor));
}));

usersRouter.delete("/:id/qr", h(async (req, res) => {
  const actor = requireAuth(req).user.id;
  await qr.revokeQr(String(req.params.id), actor);
  res.status(204).end();
}));

