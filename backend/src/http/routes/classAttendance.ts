import { Router } from "express";
import { z } from "zod";
import * as classAttendanceService from "../../services/classAttendance.js";
import { body, h } from "../util.js";
import { requireAuth } from "../middleware/auth.js";
import { traced } from "../../log/trace.js";
import { madeAtOf } from "../middleware/madeAt.js";

// The scanned code is a student's card: kept out of the log.
const svc = traced("classAttendance", classAttendanceService, { secretArgs: { scan: [2] } });

type Req = Parameters<typeof requireAuth>[0];
const me = (req: Req) => requireAuth(req).user.id;
const param = (req: Req, k: string) => String(req.params[k]);

const open = z.object({ date: z.string().max(10), period: z.number().int().min(1).max(20), classId: z.string().min(1).max(100) });
const scan = z.object({ code: z.string().max(200) });
const mark = z.object({ present: z.boolean() });

/**
 * Signed in only: the service lets a teacher reach the classes they took and
 * nothing else (docs/design-class-attendance.md, rule 1).
 */
export const classAttendanceRouter = Router();

classAttendanceRouter.get("/mine", h(async (req, res) => {
  const days = typeof req.query.days === "string" ? Number(req.query.days) : undefined;
  res.json(await svc.myMeetings(me(req), days));
}));
/** The teacher's past sheets, newest first: `?stream=BCA&classId=…&before=<last id>`. */
classAttendanceRouter.get("/sheets", h(async (req, res) => {
  const q = (k: string) => (typeof req.query[k] === "string" && req.query[k] ? String(req.query[k]).slice(0, 100) : undefined);
  res.json(await svc.mySheets(me(req), { stream: q("stream"), classId: q("classId"), before: q("before"), limit: q("limit") ? Number(q("limit")) : undefined }));
}));
classAttendanceRouter.post("/open", h(async (req, res) => res.json(await svc.openSheet(me(req), body(open, req), undefined, madeAtOf(res)))));
classAttendanceRouter.get("/:id", h(async (req, res) => res.json(await svc.getSheet(me(req), param(req, "id")))));
classAttendanceRouter.post("/:id/scan", h(async (req, res) => res.json(await svc.scan(me(req), param(req, "id"), body(scan, req).code, undefined, madeAtOf(res)))));
/** A student's photo, shown with each scan: only to the teacher of a sheet the student is on. */
classAttendanceRouter.get("/:id/students/:studentId/photo", h(async (req, res) => {
  const p = await svc.photoForSheet(me(req), param(req, "id"), param(req, "studentId"));
  res.set({ "Content-Type": p.mime, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" });
  res.send(p.bytes);
}));
classAttendanceRouter.put("/:id/students/:studentId", h(async (req, res) =>
  res.json(await svc.setMark(me(req), param(req, "id"), param(req, "studentId"), body(mark, req).present, undefined, madeAtOf(res)))));
