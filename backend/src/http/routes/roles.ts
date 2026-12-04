import { Router } from "express";
import * as rolesService from "../../services/roles.js";
import * as permissionsService from "../../services/permissions.js";
import { roleCreate, roleUpdate, rolePermissionsSet } from "../../validation/schemas.js";
import { body, h } from "../util.js";
import { requireAuth } from "../middleware/auth.js";
import { traced } from "../../log/trace.js";

const svc = traced("roles", rolesService);
const { listPermissions } = traced("permissions", permissionsService);

/**
 * Role & permission management, all behind `roles.manage` (applied at mount).
 * The permission catalog is read-only (code-owned); it's exposed here so the
 * role editor can list the checkboxes it offers.
 */
export const rolesRouter = Router();

rolesRouter.get("/", h(async (_req, res) => res.json(await svc.listRoles())));
rolesRouter.get("/:id", h(async (req, res) => res.json(await svc.getRole(String(req.params.id)))));

rolesRouter.post("/", h(async (req, res) => {
  const actor = requireAuth(req).session.actorUserId ?? requireAuth(req).user.id;
  res.status(201).json(await svc.createRole(body(roleCreate, req), actor));
}));

rolesRouter.patch("/:id", h(async (req, res) => {
  const actor = requireAuth(req).session.actorUserId ?? requireAuth(req).user.id;
  res.json(await svc.updateRole(String(req.params.id), body(roleUpdate, req), actor));
}));

rolesRouter.delete("/:id", h(async (req, res) => {
  const actor = requireAuth(req).session.actorUserId ?? requireAuth(req).user.id;
  await svc.deleteRole(String(req.params.id), actor);
  res.status(204).end();
}));

rolesRouter.put("/:id/permissions", h(async (req, res) => {
  const actor = requireAuth(req).session.actorUserId ?? requireAuth(req).user.id;
  const { permissions } = body(rolePermissionsSet, req);
  res.json(await svc.setRolePermissions(String(req.params.id), permissions, actor));
}));

/** The catalog, for building the role editor. */
export const permissionsRouter = Router();
permissionsRouter.get("/", h(async (_req, res) => res.json(await listPermissions())));
