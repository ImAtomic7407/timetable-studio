import { Router } from "express";
import * as accountService from "../../services/studentAccounts.js";
import { h } from "../util.js";
import { requireAuth } from "../middleware/auth.js";
import { traced } from "../../log/trace.js";

// A card or a new password is a secret: it is handed to the person asking and never written to the log.
const svc = traced("studentAccounts", accountService, { secretResults: ["viewCard", "issueCard", "resetPassword", "viewAs"] });

type Req = Parameters<typeof requireAuth>[0];
/** The real person acting, even while they are viewing as someone else. */
const actor = (req: Req) => {
  const ctx = requireAuth(req);
  return ctx.session.actorUserId ?? ctx.user.id;
};
const sid = (req: Req) => String(req.params.studentId);

/** Gated at the mount by `students.accounts`, for every method. */
export const studentAccountsRouter = Router();

studentAccountsRouter.get("/:studentId/qr", h(async (req, res) => res.json(await svc.cardStatus(sid(req)))));
studentAccountsRouter.get("/:studentId/qr/card", h(async (req, res) => res.json({ card: await svc.viewCard(actor(req), sid(req)) })));
studentAccountsRouter.post("/:studentId/qr", h(async (req, res) => res.json(await svc.issueCard(actor(req), sid(req)))));
studentAccountsRouter.post("/:studentId/reset-password", h(async (req, res) => res.json(await svc.resetPassword(actor(req), sid(req)))));
studentAccountsRouter.post("/:studentId/view-as", h(async (req, res) => res.json(await svc.viewAs(actor(req), sid(req)))));
