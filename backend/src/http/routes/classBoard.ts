import { Router } from "express";
import { z } from "zod";
import * as boardService from "../../services/classBoard.js";
import { body, h } from "../util.js";
import { requireAuth } from "../middleware/auth.js";
import { traced } from "../../log/trace.js";
import { sendFile, wantsPreview } from "../sendFile.js";

// Files are sent as they are; never written to the log.
const svc = traced("classBoard", boardService, { secretResults: ["myHomeworkFile"] });

type Req = Parameters<typeof requireAuth>[0];
const me = (req: Req) => requireAuth(req).user.id;
const param = (req: Req, k: string) => String(req.params[k]);

const day = z.string().max(10);
/** The service gives the exact refusals (10 files, caption length); this only keeps the shape sane. */
const files = z.array(z.object({
  uploadId: z.string().max(100).optional(),
  fileId: z.string().max(100).optional(),
  caption: z.string().max(1000).optional(),
  name: z.string().max(300).optional(),
})).max(50);
const newHomework = z.object({
  classId: z.string().max(100),
  subjectId: z.string().max(100),
  title: z.string().max(400),
  details: z.string().max(5000).optional(),
  dueDate: day,
  files: files.optional(),
});
const homeworkChange = z.object({ title: z.string().max(400).optional(), details: z.string().max(5000).optional(), dueDate: day.optional(), files: files.optional() });
const notice = z.object({
  title: z.string().max(400).optional(),
  body: z.string().max(10000).optional(),
  until: day.nullable().optional(),
  classIds: z.array(z.string().max(100)).max(60).optional(),
});

/** Mounted behind `homework.post`: a teacher posts for the classes they teach, and changes only their own. */
export const classBoardRouter = Router();

classBoardRouter.get("/classes", h(async (req, res) => res.json(await svc.myClasses(me(req)))));
classBoardRouter.get("/mine", h(async (req, res) => res.json(await svc.mine(me(req)))));

classBoardRouter.post("/homework", h(async (req, res) => res.status(201).json(await svc.createHomework(me(req), body(newHomework, req)))));
classBoardRouter.patch("/homework/:id", h(async (req, res) => res.json(await svc.updateHomework(me(req), param(req, "id"), body(homeworkChange, req)))));
classBoardRouter.delete("/homework/:id", h(async (req, res) => {
  await svc.removeHomework(me(req), param(req, "id"));
  res.status(204).end();
}));
/** A file on your own homework: `?inline=1` opens a PDF or picture in the page, `?preview=1` gives a picture's small copy. */
classBoardRouter.get("/homework/:id/files/:fileId", h(async (req, res) => {
  const f = await svc.myHomeworkFile(me(req), param(req, "id"), param(req, "fileId"), { preview: wantsPreview(req) });
  sendFile(req, res, f, "private, no-cache");
}));

classBoardRouter.post("/notices", h(async (req, res) => res.status(201).json(await svc.createClassNotice(me(req), body(notice, req)))));
classBoardRouter.patch("/notices/:id", h(async (req, res) => res.json(await svc.updateClassNotice(me(req), param(req, "id"), body(notice, req)))));
classBoardRouter.delete("/notices/:id", h(async (req, res) => {
  await svc.removeClassNotice(me(req), param(req, "id"));
  res.status(204).end();
}));
