import { Router } from "express";
import * as historyService from "../../services/history.js";
import { h } from "../util.js";
import { requireAuth } from "../middleware/auth.js";
import { traced } from "../../log/trace.js";

const { listChanges, undo } = traced("history", historyService);

/**
 * The change history, behind `audit.read` (applied at mount). The list holds
 * summaries only; an undo checks the area's own permissions again.
 */
export const historyRouter = Router();
historyRouter.get("/", h(async (req, res) => {
  const n = Math.trunc(Number(req.query.limit));
  const limit = Number.isFinite(n) && n > 0 ? n : undefined;
  const area = req.query.area ? String(req.query.area) : undefined;
  const before = req.query.before ? String(req.query.before) : undefined;
  res.json(await listChanges({ limit, area, before }));
}));
historyRouter.post("/:id/undo", h(async (req, res) => {
  res.json(await undo(String(req.params.id), requireAuth(req).user.id));
}));
