import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import * as membershipService from "../../services/memberships.js";
import { body, h } from "../util.js";
import { requireAuth } from "../middleware/auth.js";
import { ForbiddenError } from "../../services/errors.js";
import { traced } from "../../log/trace.js";

const svc = traced("memberships", membershipService);

type Req = Parameters<typeof requireAuth>[0];
const me = (req: Req) => requireAuth(req).user.id;
const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const num = (v: unknown) => (typeof v === "string" && v && Number.isFinite(Number(v)) ? Number(v) : undefined);
const STATES = ["REQUESTED", "CONFIRMED", "DECLINED", "ENDED", "all"] as const;
const stateOf = (v: unknown) => (typeof v === "string" && (STATES as readonly string[]).includes(v) ? (v as (typeof STATES)[number]) : undefined);
const seesContacts = (req: Req) => requireAuth(req).permissions.has("students.contacts");

/** Any one of these permissions lets the request through. */
const anyOf = (...keys: string[]) => (req: Request, _res: Response, next: NextFunction) => {
  const auth = requireAuth(req);
  return keys.some((k) => auth.permissions.has(k)) ? next() : next(new ForbiddenError());
};

const ask = z.object({ studentId: z.string().max(60), optionId: z.string().max(60), note: z.string().max(400).nullable().optional() }).strict();
/** A ready reason ("Paid at the office") and/or a short note; the body may be left out. */
const decision = z.object({ note: z.string().max(400).nullable().optional() }).strict().optional();

/**
 * Club requests and memberships. Each route checks its own permission:
 * reading needs `students.read` (or `students.manage`), recording a student's
 * request `students.manage`, confirming, declining and ending `students.memberships`.
 */
export const membershipsRouter = Router();

const filterOf = (req: Request) => ({
  state: stateOf(req.query.state), fieldId: str(req.query.fieldId), optionId: str(req.query.optionId), studentId: str(req.query.studentId),
});

membershipsRouter.get("/", anyOf("students.read", "students.manage"), h(async (req, res) => {
  res.json(await svc.list({ ...filterOf(req), limit: num(req.query.limit), before: str(req.query.before) }, { details: seesContacts(req) }));
}));
membershipsRouter.get("/count", anyOf("students.read", "students.manage"), h(async (req, res) => res.json(await svc.count(filterOf(req), { details: seesContacts(req) }))));

membershipsRouter.post("/", anyOf("students.manage"), h(async (req, res) => res.status(201).json(await svc.request(me(req), body(ask, req)))));
membershipsRouter.post("/:id/confirm", anyOf("students.memberships"), h(async (req, res) => res.json(await svc.confirm(me(req), String(req.params.id), body(decision, req)))));
membershipsRouter.post("/:id/decline", anyOf("students.memberships"), h(async (req, res) => res.json(await svc.decline(me(req), String(req.params.id), body(decision, req)))));
membershipsRouter.post("/:id/end", anyOf("students.memberships"), h(async (req, res) => res.json(await svc.end(me(req), String(req.params.id), body(decision, req)))));
