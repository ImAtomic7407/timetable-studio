import { Router } from "express";
import { z } from "zod";
import * as messageService from "../../services/messages.js";
import { body, h } from "../util.js";
import { requireAuth, requirePermission } from "../middleware/auth.js";
import { traced } from "../../log/trace.js";

// What people write to each other never reaches the log.
const svc = traced("messages", messageService, { secretArgs: { sendMine: [1], declineCover: [2], sendToTeacher: [1], answerDecline: [2] } });

const textBody = z.object({ body: z.string().max(1000) });
const answerBody = z.object({ answer: z.enum(["let_off", "keep"]), note: z.string().max(300).optional() });

type Req = Parameters<typeof requireAuth>[0];
/** The account signed in — a teacher writes as themself. */
const me = (req: Req) => requireAuth(req).user.id;
/** The real person acting, even while a dev is signed in as someone else. */
const actor = (req: Req) => {
  const auth = requireAuth(req);
  return auth.session.actorUserId ?? auth.user.id;
};
const param = (req: Req, k: string) => String(req.params[k]);
const dateQ = (req: Req) => (typeof req.query.date === "string" ? req.query.date : undefined);

/** Mounted after `authenticate`; each route checks its own permission. */
export const messagesRouter = Router();

// A teacher's own conversation with the office, and the covers they are down for.
const teacher = requirePermission("leave.request");
messagesRouter.get("/mine", teacher, h(async (req, res) => res.json(await svc.myThread(me(req)))));
messagesRouter.post("/mine", teacher, h(async (req, res) =>
  res.status(201).json(await svc.sendMine(me(req), body(textBody, req).body))));
messagesRouter.post("/mine/read", teacher, h(async (req, res) => res.json(await svc.readMine(me(req)))));
/** `?dates=a,b,…` gives the covers of several days (up to two weeks) in one answer. */
messagesRouter.get("/mine/covers", teacher, h(async (req, res) => {
  const dates = typeof req.query.dates === "string" ? req.query.dates.split(",").filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).slice(0, 14) : [];
  if (!dates.length) return res.json(await svc.myCovers(me(req), dateQ(req)));
  res.json((await Promise.all(dates.map((d) => svc.myCovers(me(req), d)))).flat());
}));
/** `?ids=a,b,…` gives the covers the conversation mentions, as they stand now. */
messagesRouter.get("/mine/covers/by-id", teacher, h(async (req, res) => {
  const ids = typeof req.query.ids === "string" ? req.query.ids.split(",").filter(Boolean).slice(0, 60) : [];
  res.json(ids.length ? await svc.coversById(me(req), ids) : []);
}));
messagesRouter.post("/mine/covers/:id/accept", teacher, h(async (req, res) =>
  res.json(await svc.acceptCover(me(req), param(req, "id")))));
messagesRouter.post("/mine/covers/:id/decline", teacher, h(async (req, res) =>
  res.json(await svc.declineCover(me(req), param(req, "id"), body(textBody, req).body))));

// The office: whoever arranges cover reads and answers teachers.
const office = requirePermission("attendance.mark");
messagesRouter.get("/threads", office, h(async (_req, res) => res.json(await svc.threads())));
messagesRouter.get("/threads/:userId", office, h(async (req, res) => res.json(await svc.readThread(param(req, "userId")))));
messagesRouter.post("/threads/:userId", office, h(async (req, res) =>
  res.status(201).json(await svc.sendToTeacher(param(req, "userId"), body(textBody, req).body, actor(req)))));
messagesRouter.post("/covers/:id/answer", office, h(async (req, res) => {
  const { answer, note } = body(answerBody, req);
  res.json(await svc.answerDecline(param(req, "id"), answer, note, actor(req)));
}));
