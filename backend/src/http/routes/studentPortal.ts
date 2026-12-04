import { Router, type NextFunction, type Request, type Response } from "express";
import * as portalService from "../../services/studentPortal.js";
import { ForbiddenError } from "../../services/errors.js";
import { STUDENT_ROLE_KEY } from "../../auth/permissions.js";
import { h } from "../util.js";
import { requireAuth } from "../middleware/auth.js";
import * as doubtService from "../../services/doubts.js";
import * as requestService from "../../services/fieldRequests.js";
import { whoAmI } from "../../services/studentWho.js";
import * as libraryService from "../../services/library.js";
import * as notificationService from "../../services/notifications.js";
import * as controlService from "../../services/notificationControls.js";
import { body } from "../util.js";
import { z } from "zod";
import { traced } from "../../log/trace.js";
import { holderOfUser } from "../../services/access.js";
import { sendFile, wantsPreview } from "../sendFile.js";

// Replies hold the student's own name, roll no., marks and files: kept out of the log.
const svc = traced("studentPortal", portalService, { secretResults: ["home", "attendance", "materialFile", "homeworkFile", "myPhoto", "myCard"] });
// Doubts and answers to the office are private: never logged.
const doubts = traced("doubts", doubtService, { secretArgs: { studentSend: [2, 3] }, secretResults: ["studentList", "studentThread", "studentSend"] });
const requests = traced("fieldRequests", requestService, { secretArgs: { answer: [0, 3], openFor: [0] }, secretResults: ["openFor", "answer"] });
const library = traced("library", libraryService, { secretResults: ["mine"] });
const viewing = (req: Request) => Boolean(requireAuth(req).session.actorUserId);

const me = (req: Request) => requireAuth(req).user.id;
const q = (req: Request, k: string) => (typeof req.query[k] === "string" && req.query[k] ? String(req.query[k]).slice(0, 100) : undefined);

/** Only a student's own sign-in (or a staff member's "view as" of one) reaches this area. */
function studentsOnly(req: Request, _res: Response, next: NextFunction) {
  if (requireAuth(req).user.role.key !== STUDENT_ROLE_KEY) return next(new ForbiddenError("This is the students' area"));
  next();
}

/**
 * Mounted at /api/student. Mostly read only; a student writes only to their own
 * doubts and to the one field an office request asks for.
 */
export const studentPortalRouter = Router();
studentPortalRouter.use(studentsOnly);
// Nobody else's pages are ever cached by a browser or a proxy on the way.
studentPortalRouter.use((_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});

const text = z.object({ ref: z.string().max(100), text: z.string().max(10000) }).strict();
const value = z.object({ value: z.unknown() }).passthrough();

/** Staff viewing as a student read what the student sees; nothing they do there may change it. */
const noViewing = (req: Request) => {
  if (viewing(req)) throw new ForbiddenError("Viewing as the student: nothing can be changed here");
};
const notifications = traced("notifications", notificationService, { secretResults: ["listFor", "markRead", "markAllRead"] });
const controls = traced("notificationControls", controlService);
const muteBody = z.object({ muted: z.boolean() }).strict();
// The student's bell and their Settings switches: the same as staff have at /api/notifications.
studentPortalRouter.get("/notifications", h(async (req, res) => res.json(await notifications.listFor(me(req)))));
studentPortalRouter.post("/notifications/read-all", h(async (req, res) => {
  noViewing(req);
  res.json(await notifications.markAllRead(me(req)));
}));
studentPortalRouter.post("/notifications/:id/read", h(async (req, res) => {
  noViewing(req);
  res.json(await notifications.markRead(me(req), String(req.params.id)));
}));
studentPortalRouter.get("/notifications/kinds", h(async (req, res) => res.json(await controls.mine(me(req)))));
studentPortalRouter.put("/notifications/mutes/:category", h(async (req, res) => {
  noViewing(req);
  res.json(await controls.setMute(me(req), String(req.params.category), body(muteBody, req).muted));
}));

studentPortalRouter.get("/doubts",h(async (req, res) => res.json(await doubts.studentList(me(req), viewing(req)))));
studentPortalRouter.get("/doubts/:id", h(async (req, res) => res.json(await doubts.studentThread(me(req), viewing(req), String(req.params.id)))));
studentPortalRouter.post("/doubts", h(async (req, res) => {
  const b = body(text, req);
  res.status(201).json(await doubts.studentSend(me(req), viewing(req), b.ref, b.text));
}));
studentPortalRouter.get("/requests", h(async (req, res) => res.json({ requests: await requests.openFor(await whoAmI(me(req))) })));
/** The field comes from the request, never from the body: only `value` is read. */
studentPortalRouter.post("/requests/:id", h(async (req, res) => {
  const b = body(value, req);
  res.json(await requests.answer(await whoAmI(me(req)), viewing(req), String(req.params.id), b.value));
}));
studentPortalRouter.get("/photo", h(async (req, res) => {
  const p = await svc.myPhoto(me(req));
  res.set({ "Content-Type": p.mime, "X-Content-Type-Options": "nosniff" });
  res.send(p.bytes);
}));
studentPortalRouter.get("/card", h(async (req, res) => res.json(await svc.myCard(me(req), viewing(req)))));
/** Staff viewing as the student see the contact details and private card fields only with `students.contacts`. */
const showsPrivate = async (req: Request) => {
  const actor = requireAuth(req).session.actorUserId;
  if (!actor) return true;
  const holder = await holderOfUser(actor);
  return holder.isSystem || holder.keys.has("students.contacts");
};
studentPortalRouter.get("/home", h(async (req, res) => res.json(await svc.home(me(req), new Date(), { showPrivate: await showsPrivate(req) }))));
/** The student's own library hours: this month, the pace, the last days. Always their own (no id in the path). */
studentPortalRouter.get("/library", h(async (req, res) => res.json(await library.mine((await whoAmI(me(req))).id))));
/** Every class register of the student's, newest first: `?before=<cursor>&limit=&subject=`. */
studentPortalRouter.get("/attendance", h(async (req, res) => {
  const limit = q(req, "limit");
  res.json(await svc.attendance(me(req), { before: q(req, "before"), subject: q(req, "subject"), limit: limit ? Number(limit) : undefined }));
}));
/** The material's first file, where older screens look for it. `?inline=1` opens a PDF or picture in the page. */
studentPortalRouter.get("/material/:id/file", h(async (req, res) => {
  sendFile(req, res, await svc.materialFile(me(req), String(req.params.id)));
}));
/** One file on it: `?inline=1` opens it in the page, `?preview=1` gives a picture's small copy. */
studentPortalRouter.get("/material/:id/files/:fileId", h(async (req, res) => {
  sendFile(req, res, await svc.materialFile(me(req), String(req.params.id), String(req.params.fileId), { preview: wantsPreview(req) }));
}));
/** A file on homework set for the student's class: `?inline=1` and `?preview=1` as for material. */
studentPortalRouter.get("/homework/:id/files/:fileId", h(async (req, res) => {
  sendFile(req, res, await svc.homeworkFile(me(req), String(req.params.id), String(req.params.fileId), { preview: wantsPreview(req) }));
}));
