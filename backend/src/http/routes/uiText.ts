import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import * as uiTextService from "../../services/uiText.js";
import { ForbiddenError } from "../../services/errors.js";
import { body, h } from "../util.js";
import { requireAuth } from "../middleware/auth.js";
import { traced } from "../../log/trace.js";

const svc = traced("uiText", uiTextService);

/** Mounted at /api/ui-text before sign-in: every screen, the sign-in page included, reads the words. */
export const uiTextReadRouter = Router();
uiTextReadRouter.get("/", h(async (_req, res) => res.json(await svc.list())));

/** Only someone who may change the words (`mayEditWords`) gets past. */
async function mayWrite(req: Request, _res: Response, next: NextFunction) {
  try {
    const ctx = requireAuth(req);
    next(await uiTextService.mayEditWords(ctx.permissions, ctx.session.actorUserId) ? undefined : new ForbiddenError());
  } catch (err) {
    next(err);
  }
}

const line = z.string().max(uiTextService.MAX_CHARS * 2);
const change = z.object({
  app: z.string().max(20),
  place: z.string().max(80),
  original: line,
  text: line.nullable(),
  hidden: z.boolean(),
  version: z.number().int().positive().optional(),
}).strict();

/** Mounted at /api/ui-text after sign-in and before the student fence (see `mayWrite`). */
export const uiTextWriteRouter = Router();
uiTextWriteRouter.use(mayWrite);
const actorOf = (req: Request) => {
  const ctx = requireAuth(req);
  return ctx.session.actorUserId ?? ctx.user.id;
};
uiTextWriteRouter.put("/", h(async (req, res) => res.json(await svc.save(actorOf(req), body(change, req)))));
uiTextWriteRouter.delete("/:id", h(async (req, res) => res.json(await svc.remove(actorOf(req), String(req.params.id).slice(0, 100)))));
