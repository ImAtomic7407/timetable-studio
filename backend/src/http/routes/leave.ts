import { Router } from "express";
import { z } from "zod";
import * as leaveService from "../../services/leave.js";
import * as notificationService from "../../services/notifications.js";
import * as coverService from "../../services/cover.js";
import * as controlService from "../../services/notificationControls.js";
import { ForbiddenError } from "../../services/errors.js";
import { body, h } from "../util.js";
import { requireAuth, requirePermission } from "../middleware/auth.js";
import { traced } from "../../log/trace.js";

const leave = traced("leave", leaveService);
const notifications = traced("notifications", notificationService);
const controls = traced("notificationControls", controlService);
const onBody = z.object({ on: z.boolean() }).strict();
const muteBody = z.object({ muted: z.boolean() }).strict();

const part = z.enum(["full", "first_half", "second_half"]);
const leaveBody = z.object({
  fromDate: z.string().trim().min(1),
  toDate: z.string().trim().optional(),
  part: part.optional(),
  reason: z.string().max(300).optional(),
});
const addBody = leaveBody.extend({ teacherKey: z.string().trim().min(1) });
const decisionBody = z.object({ approve: z.boolean(), note: z.string().max(300).optional() });

type Req = Parameters<typeof requireAuth>[0];
/** The account signed in — a teacher asks for leave as themself. */
const me = (req: Req) => requireAuth(req).user.id;
/** The real person acting, even while a dev is signed in as someone else. */
const actor = (req: Req) => {
  const auth = requireAuth(req);
  return auth.session.actorUserId ?? auth.user.id;
};
const param = (req: Req, k: string) => String(req.params[k]);
const cover = traced("cover", coverService);

/** Leave changed: covers on those days are checked again (a cover teacher now away loses the cover). */
async function recheck<T extends { fromDate: string; toDate: string }>(out: T, req: Req) {
  await cover.reconcileRange(out.fromDate, out.toDate, new Date(), actor(req));
  return out;
}

/** Mounted after `authenticate`; each route checks its own permission. */
export const leaveRouter = Router();

// A teacher's own leave.
leaveRouter.get("/mine", requirePermission("leave.request"), h(async (req, res) =>
  res.json(await leave.myLeave(me(req)))));
leaveRouter.post("/mine", requirePermission("leave.request"), h(async (req, res) =>
  res.status(201).json(await leave.requestLeave(body(leaveBody, req), me(req)))));

// Everyone's leave, for whoever answers it.
leaveRouter.get("/", requirePermission("leave.approve"), h(async (req, res) =>
  res.json(await leave.listLeave({
    since: typeof req.query.since === "string" ? req.query.since : undefined,
    teacherKey: typeof req.query.teacher === "string" ? req.query.teacher : undefined,
  }))));
leaveRouter.post("/", requirePermission("leave.approve"), h(async (req, res) =>
  res.status(201).json(await recheck(await leave.addLeave(body(addBody, req), actor(req)), req))));
leaveRouter.post("/:id/decision", requirePermission("leave.approve"), h(async (req, res) =>
  res.json(await recheck(await leave.decideLeave(param(req, "id"), body(decisionBody, req), actor(req)), req))));

// Either side may cancel; the service checks it is theirs to cancel.
leaveRouter.post("/:id/cancel", h(async (req, res) => {
  const auth = requireAuth(req);
  if (!auth.permissions.has("leave.request") && !auth.permissions.has("leave.approve")) {
    return res.status(403).json({ error: { code: "forbidden", message: "You do not have permission to do that" } });
  }
  res.json(await recheck(await leave.cancelLeave(param(req, "id"), { userId: me(req), canApprove: auth.permissions.has("leave.approve") }), req));
}));

/** Anyone signed in reads their own notifications. */
export const notificationsRouter = Router();

notificationsRouter.get("/", h(async (req, res) => res.json(await notifications.listFor(me(req)))));
notificationsRouter.post("/read-all", h(async (req, res) => res.json(await notifications.markAllRead(me(req)))));
notificationsRouter.post("/:id/read", h(async (req, res) =>
  res.json(await notifications.markRead(me(req), param(req, "id")))));
// Settings: the categories that can reach this person, and the ones they switched off.
notificationsRouter.get("/kinds", h(async (req, res) => res.json(await controls.mine(me(req)))));
// A person's own choice: someone signed in as them cannot make it for them.
notificationsRouter.put("/mutes/:category", h(async (req, res) => {
  if (requireAuth(req).session.actorUserId) throw new ForbiddenError("Only the person themself can change this");
  res.json(await controls.setMute(me(req), param(req, "category"), body(muteBody, req).muted));
}));
// Management › Notifications: the college's switch for every kind.
notificationsRouter.get("/switches", requirePermission("notifications.manage"), h(async (_req, res) => res.json(await controls.switches())));
notificationsRouter.put("/switches/:kind", requirePermission("notifications.manage"), h(async (req, res) =>
  res.json(await controls.setSwitch(param(req, "kind"), body(onBody, req).on, actor(req)))));
