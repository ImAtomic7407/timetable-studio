import { Router } from "express";
import { z } from "zod";
import { FIELD_KINDS, FIELD_LIMITS } from "@core";
import * as fieldService from "../../services/studentFields.js";
import { body, h } from "../util.js";
import { requireAuth } from "../middleware/auth.js";
import { traced } from "../../log/trace.js";

const svc = traced("studentFields", fieldService);

type Req = Parameters<typeof requireAuth>[0];
const me = (req: Req) => requireAuth(req).user.id;
const id = (req: Req) => String(req.params.id);

/** The rules are checked against the kind by @core `checkRules`; here only their shape as a plain object. */
const rules = z.record(z.string().max(30), z.unknown());
const option = z.object({ label: z.string().max(200), capacity: z.number().int().nullable().optional() }).strict();
const flags = {
  showInList: z.boolean().optional(),
  inHeading: z.boolean().optional(),
  searchable: z.boolean().optional(),
  required: z.boolean().optional(),
  private: z.boolean().optional(),
  onCard: z.boolean().optional(),
};
const field = z.object({
  label: z.string().max(200),
  kind: z.enum(FIELD_KINDS),
  rules: rules.optional(),
  ...flags,
  options: z.array(option).max(FIELD_LIMITS.options).optional(),
}).strict();
const change = z.object({
  version: z.number().int(),
  label: z.string().max(200).optional(),
  kind: z.enum(FIELD_KINDS).optional(),
  rules: rules.optional(),
  ...flags,
}).strict();
const order = z.object({ ids: z.array(z.string().max(60)).max(200) }).strict();
const optionChange = z.object({
  label: z.string().max(200).optional(),
  capacity: z.number().int().nullable().optional(),
  archived: z.boolean().optional(),
}).strict();

/**
 * Gated at the mount: reading needs `students.read` (or `students.manage`/`students.settings`),
 * any change `students.settings`. Private fields are listed for everyone; only their values are private.
 */
export const studentFieldsRouter = Router();

studentFieldsRouter.get("/", h(async (req, res) => res.json(await svc.list({ archived: req.query.archived === "1" || req.query.archived === "true" }))));
studentFieldsRouter.get("/:id/usage", h(async (req, res) => res.json(await svc.usage(id(req)))));

studentFieldsRouter.post("/", h(async (req, res) => res.status(201).json(await svc.create(me(req), body(field, req)))));
studentFieldsRouter.post("/order", h(async (req, res) => res.json(await svc.reorder(me(req), body(order, req).ids))));
studentFieldsRouter.patch("/:id", h(async (req, res) => res.json(await svc.update(me(req), id(req), body(change, req)))));
studentFieldsRouter.post("/:id/archive", h(async (req, res) => res.json(await svc.archive(me(req), id(req)))));
studentFieldsRouter.post("/:id/restore", h(async (req, res) => res.json(await svc.restore(me(req), id(req)))));
studentFieldsRouter.delete("/:id", h(async (req, res) => res.json(await svc.remove(me(req), id(req)))));

studentFieldsRouter.post("/:id/options", h(async (req, res) => res.status(201).json(await svc.addOption(me(req), id(req), body(option, req)))));
studentFieldsRouter.post("/:id/options/order", h(async (req, res) => res.json(await svc.reorderOptions(me(req), id(req), body(order, req).ids))));
studentFieldsRouter.patch("/:id/options/:optionId", h(async (req, res) => {
  res.json(await svc.changeOption(me(req), id(req), String(req.params.optionId), body(optionChange, req)));
}));
