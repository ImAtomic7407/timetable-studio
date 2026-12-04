import { Router } from "express";
import * as auditService from "../../services/audit.js";
import { h } from "../util.js";
import { traced } from "../../log/trace.js";

const { listAudit } = traced("audit", auditService);

/** The security trail, behind `audit.read` (applied at mount). Read-only. */
export const auditRouter = Router();
auditRouter.get("/", h(async (req, res) => {
  const limit = req.query.limit ? Number(req.query.limit) : undefined;
  const action = req.query.action ? String(req.query.action) : undefined;
  const before = req.query.before ? String(req.query.before) : undefined;
  res.json(await listAudit({ limit, action, before }));
}));
