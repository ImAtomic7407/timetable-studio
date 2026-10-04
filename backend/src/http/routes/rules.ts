import { Router } from "express";
import * as rulesService from "../../services/rules.js";
import { ruleConfigWrite } from "../../validation/schemas.js";
import { body, h } from "../util.js";
import { traced } from "../../log/trace.js";

const svc = traced("rules", rulesService);

/**
 * The GLOBAL rule book. Addressed by the catalog `key`, not by a ConstraintConfig
 * id — a caller wants "what is teacher_clash set to", and whether a config row
 * has ever been written for it is this API's business, not theirs.
 *
 * PUT rather than POST/PATCH: the body is the whole setting for one rule, and
 * sending it twice leaves the same single row behind.
 *
 * Who may call what is decided at the mount point in server.ts: reading needs
 * only a session, writing needs `rules.manage`.
 */
export const rulesRouter = Router();

rulesRouter.get("/", h(async (_req, res) => res.json(await svc.listRuleBook())));
rulesRouter.get("/:key", h(async (req, res) => res.json(await svc.getRuleBookEntry(String(req.params.key)))));
rulesRouter.put("/:key", h(async (req, res) =>
  res.json(await svc.setRuleBookEntry(String(req.params.key), body(ruleConfigWrite, req)))));
