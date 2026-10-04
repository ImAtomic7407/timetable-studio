import { Router } from "express";
import { z } from "zod";
import * as attendanceService from "../../services/attendance.js";
import * as cover from "../../services/cover.js";
import { localDate } from "../../services/attendance.js";
import { body, h } from "../util.js";
import { requireAuth } from "../middleware/auth.js";
import { traced } from "../../log/trace.js";

const svc = traced("attendance", attendanceService, { secretArgs: { scan: [0] } });

const status = z.enum(["not_in", "on_time", "late", "half_day", "on_leave"]);
const scanBody = z.object({ code: z.string().trim().min(1) });
const markBody = z.object({
  teacherKey: z.string().trim().min(1),
  date: z.string().optional(),
  status: status.optional(),
  at: z.string().optional(),
  note: z.string().max(300).optional(),
});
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
attendanceRouter.post("/marks", h(async (req, res) => {
  const input = body(markBody, req);
  const out = await svc.markByHand(input, actor(req));
  await cover.releaseOnArrival(out.date, new Date(), actor(req));
  res.json(out);
}));
attendanceRouter.patch("/times", h(async (req, res) =>
  res.json(await svc.changeTimes(body(timesBody, req), actor(req)))));
