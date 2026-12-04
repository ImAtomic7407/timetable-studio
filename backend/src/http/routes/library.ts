import { Router } from "express";
import { z } from "zod";
import * as libraryService from "../../services/library.js";
import { body, h } from "../util.js";
import { requireAnyPermission, requireAuth, requirePermission } from "../middleware/auth.js";
import { traced } from "../../log/trace.js";

// The scanned code is a student's card: kept out of the log.
const svc = traced("library", libraryService, { secretArgs: { scan: [1], byCode: [1], studentByCard: [1] } });

type Req = Parameters<typeof requireAuth>[0];
const me = (req: Req) => requireAuth(req).user.id;
const param = (req: Req, k: string) => String(req.params[k]);

const card = z.object({ code: z.string().max(200) }).strict();
const grant = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  minutes: z.number().int(),
  reason: z.string().max(200).nullish(),
}).strict();
const fix = z.object({ minutes: z.number().int(), reason: z.string().max(200) }).strict();

const desk = requirePermission("library.desk");
const hours = requirePermission("library.hours");

/** Mounted at /api/library behind library.desk or library.hours; each route asks for the one it needs. */
export const libraryRouter = Router();

libraryRouter.post("/scan", desk, h(async (req, res) => res.json(await svc.scan(me(req), body(card, req).code))));
libraryRouter.get("/inside", desk, h(async (_req, res) => res.json(await svc.inside())));
libraryRouter.post("/visits/:id/cancel", desk, h(async (req, res) => res.json(await svc.cancelVisit(me(req), param(req, "id")))));
libraryRouter.get("/students/:id", requireAnyPermission("library.desk", "library.hours"), h(async (req, res) => res.json(await svc.studentCard(param(req, "id")))));
libraryRouter.post("/students/:id/grants", hours, h(async (req, res) => res.json(await svc.giveHours(me(req), param(req, "id"), body(grant, req)))));
libraryRouter.put("/students/:id/days/:day", desk, h(async (req, res) => res.json(await svc.fixDay(me(req), param(req, "id"), param(req, "day"), body(fix, req)))));
/** The student's photo, beside their scan: only of a student who came today. */
libraryRouter.get("/students/:id/photo", desk, h(async (req, res) => {
  const p = await svc.photoForDesk(param(req, "id"));
  res.set({ "Content-Type": p.mime, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" });
  res.send(p.bytes);
}));

/** Mounted at /api/students/by-code (students.read): a scanned card opens that student's page. */
export const byCodeRouter = Router();
byCodeRouter.post("/", h(async (req, res) => res.json(await svc.byCode(me(req), body(card, req).code))));
