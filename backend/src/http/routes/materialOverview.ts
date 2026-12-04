import { Router } from "express";
import * as materialService from "../../services/materials.js";
import * as auditService from "../../services/audit.js";
import { h } from "../util.js";
import { traced } from "../../log/trace.js";

const materials = traced("materials", materialService);
const audit = traced("audit", auditService);

/** What the developer and the registrar see of study material: the files on hand and the history. Read-only, a page at a time. */
export const materialOverviewRouter = Router();

const num = (v: unknown) => (typeof v === "string" && v ? Number(v) : undefined);
const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);

materialOverviewRouter.get("/", h(async (req, res) => {
  res.json(await materials.overview({ limit: num(req.query.limit), before: str(req.query.before) }));
}));

materialOverviewRouter.get("/history", h(async (req, res) => {
  res.json(await audit.listAudit({ action: "material.", limit: num(req.query.limit), before: str(req.query.before) }));
}));
