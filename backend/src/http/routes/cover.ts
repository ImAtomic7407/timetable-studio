import { Router } from "express";
import { z } from "zod";
import * as coverService from "../../services/cover.js";
import { body, h } from "../util.js";
import { requireAuth } from "../middleware/auth.js";
import { traced } from "../../log/trace.js";

const svc = traced("cover", coverService);

const weight = z.number().int().min(0).max(100);
const settingsBody = z.object({
  teachesClass: weight.optional(),
  workload: weight.optional(),
  sameSubject: weight.optional(),
  sameStream: weight.optional(),
  heavyAt: z.number().int().min(1).max(8).optional(),
  reset: z.boolean().optional(),
});
const assignBody = z.object({
  date: z.string().optional(),
  period: z.number().int().min(1),
  sectionId: z.string().trim().min(1),
  teacherKey: z.string().trim().min(1),
});

/** The real person acting, even while a dev is signed in as someone else. */
const actor = (req: Parameters<typeof requireAuth>[0]) => {
  const auth = requireAuth(req);
  return auth.session.actorUserId ?? auth.user.id;
};

/** Mounted behind `attendance.mark`: whoever runs the day's attendance arranges its cover. */
export const coverRouter = Router();

coverRouter.get("/day", h(async (req, res) =>
  res.json(await svc.coverDay(typeof req.query.date === "string" ? req.query.date : undefined, new Date(), actor(req)))));
coverRouter.post("/assign", h(async (req, res) =>
  res.json(await svc.assign(body(assignBody, req), actor(req)))));
coverRouter.delete("/assign/:id", h(async (req, res) =>
  res.json(await svc.takeBack(String(req.params.id), actor(req)))));
coverRouter.get("/settings", h(async (_req, res) => res.json(await svc.getSettings())));
coverRouter.put("/settings", h(async (req, res) =>
  res.json(await svc.saveSettings(body(settingsBody, req), actor(req)))));
