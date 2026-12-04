import { Router } from "express";
import { z } from "zod";
import * as noticeService from "../../services/noticeBoard.js";
import { body, h } from "../util.js";
import { requireAuth } from "../middleware/auth.js";
import * as requestService from "../../services/fieldRequests.js";
import { FIELD_KINDS, FIELD_LIMITS } from "@core";
import { traced } from "../../log/trace.js";
import { localDate } from "../../services/attendance.js";

const svc = traced("noticeBoard", noticeService);

const ids = z.array(z.string().max(100)).max(200).optional();
const reqs = traced("fieldRequests", requestService, { secretResults: ["missing"] });
const perms = (req: Parameters<typeof requireAuth>[0]) => requireAuth(req).permissions;
const newField = z.object({
  label: z.string().max(200),
  kind: z.enum(FIELD_KINDS),
  rules: z.record(z.string().max(30), z.unknown()).optional(),
  showInList: z.boolean().optional(),
  inHeading: z.boolean().optional(),
  searchable: z.boolean().optional(),
  required: z.boolean().optional(),
  private: z.boolean().optional(),
  options: z.array(z.object({ label: z.string().max(200), capacity: z.number().int().nullable().optional() }).strict()).max(FIELD_LIMITS.options).optional(),
}).strict();
const request = z.object({
  fieldId: z.string().max(100).optional(),
  newField: newField.optional(),
  note: z.string().max(2000).optional(),
  until: z.string().max(10).nullable().optional(),
  mandatory: z.boolean().optional(),
  everyone: z.boolean().optional(),
  streams: ids,
  classes: ids,
}).strict();

type Req = Parameters<typeof requireAuth>[0];
const me = (req: Req) => requireAuth(req).user.id;
const param = (req: Req, k: string) => String(req.params[k]);
const q = (req: Req, k: string) => (typeof req.query[k] === "string" && req.query[k] ? String(req.query[k]).slice(0, 100) : undefined);

const notice = z.object({
  title: z.string().max(400).optional(),
  body: z.string().max(10000).optional(),
  until: z.string().max(10).nullable().optional(),
  everyone: z.boolean().optional(),
  streamIds: ids,
  classIds: ids,
  studentIds: ids,
  teacherIds: ids,
});

/** Mounted behind `notices.manage`: the office's notices to the college, a stream or a class. */
export const noticeBoardRouter = Router();

// Information requests: the office asks students to fill in a field. Before "/:id" so the paths do not clash.
noticeBoardRouter.get("/requests", h(async (req, res) => res.json(await reqs.officeList(perms(req)))));
noticeBoardRouter.post("/requests", h(async (req, res) => res.status(201).json(await reqs.create(me(req), body(request, req), perms(req)))));
noticeBoardRouter.post("/requests/:id/close", h(async (req, res) => res.json(await reqs.close(me(req), param(req, "id"), perms(req)))));
noticeBoardRouter.get("/requests/:id/progress", h(async (req, res) => res.json(await reqs.progress(param(req, "id"), perms(req)))));
noticeBoardRouter.get("/requests/:id/missing", h(async (req, res) => res.json(await reqs.missing(param(req, "id"), perms(req), q(req, "after")))));

noticeBoardRouter.get("/targets", h(async (_req, res) => res.json(await svc.targets())));
/** Students and teachers to send to, by name or roll no. (`?q=`, two letters or more). */
noticeBoardRouter.get("/people", h(async (req, res) => res.json(await svc.people(q(req, "q")))));
/** Every notice, newest first: `?before=<cursor>&limit=`. */
noticeBoardRouter.get("/", h(async (req, res) => {
  const limit = q(req, "limit");
  res.json(await svc.officeList({ before: q(req, "before"), limit: limit ? Number(limit) : undefined }));
}));
noticeBoardRouter.post("/", h(async (req, res) => res.status(201).json(await svc.officeCreate(me(req), body(notice, req)))));
noticeBoardRouter.patch("/:id", h(async (req, res) => res.json(await svc.officeUpdate(me(req), param(req, "id"), body(notice, req)))));
noticeBoardRouter.delete("/:id", h(async (req, res) => {
  await svc.officeRemove(me(req), param(req, "id"));
  res.status(204).end();
}));

/** Any staff sign-in: a notice sent to them by name (the service answers "not found" for any other). */
export const noticesForMeRouter = Router();
noticesForMeRouter.get("/", h(async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(await svc.noticesForMe(me(req), localDate(new Date())));
}));
noticesForMeRouter.get("/:id", h(async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(await svc.noticeForMe(me(req), param(req, "id")));
}));
