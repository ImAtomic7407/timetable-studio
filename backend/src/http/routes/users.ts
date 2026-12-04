import { Router, type Request } from "express";
import * as usersService from "../../services/users.js";
import * as qrService from "../../services/qr.js";
import * as faceLoginService from "../../services/faceLogin.js";
import { assertCanActOn } from "../../services/access.js";
import { faceRegisterForBody, userCreate, userUpdate } from "../../validation/schemas.js";
import { body, h } from "../util.js";
import { requireAuth } from "../middleware/auth.js";
import { traced } from "../../log/trace.js";

// A new account's one-time password and a reset's never reach the log.
const svc = traced("users", usersService, { secretResults: ["createUser", "resetPassword"] });
const qr = traced("qr", qrService, {
  secretArgs: { qrLogin: [0], normaliseCardCode: [0] },
  secretResults: ["normaliseCardCode", "issueQr", "viewQr"],
});

// The templates, the key and both passwords of a scan never reach the log.
const faceLogin = traced("faceLogin", faceLoginService, { secretArgs: { registerFaceFor: [2] } });

/**
 * User management. The whole router sits behind `users.manage` (applied at the
 * mount point), so handlers here can assume the caller is allowed. `actor` is
 * the real person, also while viewing as someone: the audit names them, and the
 * services refuse an account that can do more than they can.
 */
export const usersRouter = Router();

const actorOf = (req: Request) => requireAuth(req).session.actorUserId ?? requireAuth(req).user.id;

/** A staff card opens its account, so only someone who holds all that account can do may see, make or cancel it. */
async function cardOf(req: Request): Promise<string> {
  const id = String(req.params.id);
  await svc.assertStaff(id);
  await assertCanActOn(id, actorOf(req));
  return id;
}

usersRouter.get("/", h(async (_req, res) => res.json(await svc.listUsers())));
// Before "/:id", or "face-login" would be taken for an id.
usersRouter.get("/face-login", h(async (_req, res) => res.json(await faceLogin.listRegistered())));
usersRouter.get("/:id", h(async (req, res) => res.json(await svc.getUser(String(req.params.id)))));

/** Without a password in the body, the reply carries a one-time `firstPassword`, shown once. */
usersRouter.post("/", h(async (req, res) => {
  res.status(201).json(await svc.createUser(body(userCreate, req), actorOf(req)));
}));

usersRouter.patch("/:id", h(async (req, res) => {
  res.json(await svc.updateUser(String(req.params.id), body(userUpdate, req), actorOf(req)));
}));

usersRouter.post("/:id/deactivate", h(async (req, res) => {
  res.json(await svc.deactivateUser(String(req.params.id), actorOf(req)));
}));

/** A one-time password, returned once so the admin can hand it over. */
usersRouter.post("/:id/reset-password", h(async (req, res) => {
  res.json(await svc.resetPassword(String(req.params.id), actorOf(req)));
}));

usersRouter.get("/:id/qr", h(async (req, res) => {
  res.json(await qr.getQrStatus(await cardOf(req)));
}));

/** The card already made, shown again. Looking is written to the audit log. */
usersRouter.get("/:id/qr/card", h(async (req, res) => {
  const id = await cardOf(req);
  res.json({ card: await qr.viewQr(id, actorOf(req)) });
}));

usersRouter.post("/:id/qr", h(async (req, res) => {
  const id = await cardOf(req);
  res.json(await qr.issueQr(id, actorOf(req)));
}));

usersRouter.delete("/:id/qr", h(async (req, res) => {
  const id = await cardOf(req);
  await qr.revokeQr(id, actorOf(req));
  res.status(204).end();
}));

/** The developer sets or changes a person's face (the rules are in services/faceLogin.ts). */
usersRouter.put("/:id/face", h(async (req, res) => {
  res.json(await faceLogin.registerFaceFor(requireAuth(req), String(req.params.id), body(faceRegisterForBody, req)));
}));

/** Take a person's face sign-in away (they are told). */
usersRouter.delete("/:id/face", h(async (req, res) => {
  await faceLogin.removeFaceOf(String(req.params.id), actorOf(req));
  res.status(204).end();
}));
