import { Router } from "express";
import * as catalogService from "../../services/catalog.js";
import { h } from "../util.js";
import { traced } from "../../log/trace.js";

const svc = traced("catalog", catalogService);

export const catalogRouter = Router();

catalogRouter.get("/constraint-rules", h(async (_req, res) => res.json(await svc.listConstraintRules())));
catalogRouter.get("/period-slots", h(async (_req, res) => res.json(await svc.listPeriodSlots())));
