import { Router } from "express";
import * as recordsService from "../../services/attendanceRecords.js";
import { h } from "../util.js";
import { traced } from "../../log/trace.js";

// Replies hold students' and teachers' names: kept out of the log.
const svc = traced("attendanceRecords", recordsService, {
  secretResults: ["teacherDay", "teacherRange", "registers", "register", "studentPercentages", "studentSummary", "week"],
});

type Req = Parameters<Parameters<typeof h>[0]>[0];
/** A short text query value, or undefined. Long or repeated values are cut, never trusted. */
const q = (req: Req, k: string) => (typeof req.query[k] === "string" && req.query[k] ? String(req.query[k]).slice(0, 100) : undefined);

/** Mounted behind `attendance.records`. Read only. */
export const attendanceRecordsRouter = Router();

/** Teachers on one day: `?date=2026-10-14` (today when left out). */
attendanceRecordsRouter.get("/teachers/day", h(async (req, res) => res.json(await svc.teacherDay(q(req, "date")))));
/** Teachers over a range, at most 62 days: `?from=…&to=…`. */
attendanceRecordsRouter.get("/teachers/range", h(async (req, res) => res.json(await svc.teacherRange(q(req, "from"), q(req, "to")))));
/** Class registers, newest first: `?from&to&stream&section&before&limit`. */
attendanceRecordsRouter.get("/registers", h(async (req, res) => {
  const limit = q(req, "limit");
  res.json(await svc.registers({ from: q(req, "from"), to: q(req, "to"), stream: q(req, "stream"), section: q(req, "section"), before: q(req, "before"), limit: limit ? Number(limit) : undefined }));
}));
attendanceRecordsRouter.get("/registers/:id", h(async (req, res) => res.json(await svc.register(String(req.params.id)))));
/** The timetable's week: registers (counts), stand-ins and class strength, `?date=` (this week when left out). */
attendanceRecordsRouter.get("/week", h(async (req, res) => res.json(await svc.week(q(req, "date")))));
/** Each student's attendance over a range, in one class, one stream or the whole college: `?section=…|stream=…&from&to`. */
attendanceRecordsRouter.get("/students", h(async (req, res) =>
  res.json(await svc.studentPercentages({ section: q(req, "section"), stream: q(req, "stream"), from: q(req, "from"), to: q(req, "to") }))));
/** One student's attendance for their profile: overall, by subject, by week and by month, `?from&to`. */
attendanceRecordsRouter.get("/students/:id", h(async (req, res) =>
  res.json(await svc.studentSummary(String(req.params.id), q(req, "from"), q(req, "to")))));
