import { Router } from "express";
import { z } from "zod";
import * as attendanceService from "../../services/attendance.js";
import * as cover from "../../services/cover.js";
import * as faceMarkService from "../../services/faceMark.js";
import { localDate } from "../../services/attendance.js";
import { body, h } from "../util.js";
import { requireAuth } from "../middleware/auth.js";
import { traced } from "../../log/trace.js";

const svc = traced("attendance", attendanceService, { secretArgs: { scan: [0] } });
const faceSvc = traced("faceMark", faceMarkService, { secretArgs: { markByFace: [0] } });

const status = z.enum(["not_in", "on_time", "late", "half_day", "on_leave"]);
const scanBody = z.object({ code: z.string().trim().min(1) });
const markBody = z.object({
  teacherKey: z.string().trim().min(1),
  date: z.string().optional(),
  status: status.optional(),
  at: z.string().optional(),
  note: z.string().max(300).optional(),
});
const faceBody = z.object({
  modelVersion: z.string().trim().min(1).max(64),
  dtype: z.literal("f32"),
  templates: z.array(z.string().min(1).max(4096)).min(1).max(5),
});
const deskBody = z.object({ deskMarking: z.enum(["card", "face", "card_or_face"]) });
const timesBody = z.object({
  onTimeUntil: z.string().optional(),
  halfDayAfter: z.string().optional(),
  date: z.string().optional(),
  reset: z.boolean().optional(),
});

/** The real person acting, even while a dev is signed in as someone else. */
const actor = (req: Parameters<typeof requireAuth>[0]) => {
  const auth = requireAuth(req);
  return auth.session.actorUserId ?? auth.user.id;
};

/** Mounted behind `attendance.mark`. */
export const attendanceRouter = Router();

attendanceRouter.get("/day", h(async (req, res) =>
  res.json(await svc.dayView(typeof req.query.date === "string" ? req.query.date : undefined))));
// After a mark, covers still to come are checked again: the class goes back to a teacher who came in, and a cover teacher now on leave loses it.
attendanceRouter.post("/scan", h(async (req, res) => {
  const out = await svc.scan(body(scanBody, req).code, actor(req));
  await cover.releaseOnArrival(localDate(new Date()), new Date(), actor(req));
  res.json(out);
}));
// A face inside the box at the desk: matched here against everyone's sign-in face. Only the name goes back.
attendanceRouter.post("/face", h(async (req, res) => {
  const out = await faceSvc.markByFace(body(faceBody, req), actor(req));
  if (out.outcome === "test") return void res.json(out);
  await cover.releaseOnArrival(localDate(new Date()), new Date(), actor(req));
  res.json(out);
}));
attendanceRouter.put("/desk-marking", h(async (req, res) =>
  res.json({ deskMarking: await svc.changeDeskMarking(body(deskBody, req).deskMarking, actor(req)) })));
attendanceRouter.post("/marks", h(async (req, res) => {
  const input = body(markBody, req);
  const out = await svc.markByHand(input, actor(req));
  await cover.releaseOnArrival(out.date, new Date(), actor(req));
  res.json(out);
}));
attendanceRouter.patch("/times", h(async (req, res) =>
  res.json(await svc.changeTimes(body(timesBody, req), actor(req)))));
