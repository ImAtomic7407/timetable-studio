import { Router } from "express";
import { z } from "zod";
import * as doubtService from "../../services/doubts.js";
import { ForbiddenError } from "../../services/errors.js";
import { body, h } from "../util.js";
import { requireAuth } from "../middleware/auth.js";
import { traced } from "../../log/trace.js";

// What a student and a teacher write to each other never reaches the log.
const svc = traced("doubts", doubtService, {
  secretArgs: { studentSend: [2, 3], teacherReply: [3] },
  secretResults: ["studentList", "studentThread", "studentSend", "teacherList", "teacherThread", "teacherReply", "teacherPhoto"],
});

type Req = Parameters<typeof requireAuth>[0];
const me = (req: Req) => requireAuth(req).user.id;
/** Staff "viewing as" someone may not read or write their doubts. */
export const viewingAs = (req: Req) => Boolean(requireAuth(req).session.actorUserId);
export const doubtSvc = svc;
const param = (req: Req, k: string) => String(req.params[k]);

const reply = z.object({ text: z.string().max(10000) }).strict();
const pause = z.object({ days: z.number().int() }).strict();

/** Mounted at /api/doubts behind `doubts.answer`: a teacher's side of the students' doubts. */
export const doubtsRouter = Router();
doubtsRouter.use((_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});

doubtsRouter.get("/", h(async (req, res) => res.json(await svc.teacherList(me(req), viewingAs(req)))));
doubtsRouter.get("/:id", h(async (req, res) => res.json(await svc.teacherThread(me(req), viewingAs(req), param(req, "id")))));
/** The student's photo, for a thread this teacher owns. */
doubtsRouter.get("/:id/photo", h(async (req, res) => {
  if (viewingAs(req)) throw new ForbiddenError("Doubts are private between a student and their teacher");
  const p = await svc.teacherPhoto(me(req), param(req, "id"));
  res.set({ "Content-Type": p.mime, "X-Content-Type-Options": "nosniff" });
  res.send(p.bytes);
}));
doubtsRouter.post("/:id", h(async (req, res) => res.status(201).json(await svc.teacherReply(me(req), viewingAs(req), param(req, "id"), body(reply, req).text))));
doubtsRouter.post("/:id/answered", h(async (req, res) => res.json(await svc.teacherAnswered(me(req), viewingAs(req), param(req, "id")))));
doubtsRouter.post("/:id/pause", h(async (req, res) => res.json(await svc.teacherPause(me(req), viewingAs(req), param(req, "id"), body(pause, req).days))));
