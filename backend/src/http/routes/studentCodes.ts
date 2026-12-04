import { Router } from "express";
import { z } from "zod";
import * as passService from "../../services/studentPass.js";
import { body, h } from "../util.js";
import { requireAuth } from "../middleware/auth.js";
import { traced } from "../../log/trace.js";

// Codes are what a card holder shows to be marked present: never in the log.
const svc = traced("studentCodes", passService, { secretArgs: { checkPass: [0] }, secretResults: ["passesOf", "renewPass"] });

type Req = Parameters<typeof requireAuth>[0];
const me = (req: Req) => requireAuth(req).user.id;

const check = z.object({ code: z.string().max(200) });

/**
 * Students' signed attendance codes, for the office (mounted behind
 * students.accounts): the codes to print, a new code for a lost card, and
 * reading a code to see whose it is.
 */
export const studentCodesRouter = Router();

/** `?ids=a,b,c` (up to 200). */
studentCodesRouter.get("/", h(async (req, res) => {
  const ids = typeof req.query.ids === "string" ? req.query.ids.split(",").map((s) => s.trim()).filter(Boolean) : [];
  res.json(await svc.passesOf(ids.slice(0, 200)));
}));
studentCodesRouter.post("/check", h(async (req, res) => res.json(await svc.checkPass(body(check, req).code))));
studentCodesRouter.post("/:id/renew", h(async (req, res) => res.json(await svc.renewPass(me(req), String(req.params.id)))));
