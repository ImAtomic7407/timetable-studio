import { Router } from "express";
import { z } from "zod";
import express from "express";
import * as studentService from "../../services/students.js";
import * as photoService from "../../services/studentPhotos.js";
import { ForbiddenError } from "../../services/errors.js";
import { body, h } from "../util.js";
import { requireAuth } from "../middleware/auth.js";
import { traced } from "../../log/trace.js";

// A profile holds names, contacts and class history: kept out of the log.
const svc = traced("students", studentService, { secretResults: ["profile"] });
const photos = traced("students", photoService, { secretArgs: { setPhoto: [2] }, secretResults: ["getPhoto"] });

type Req = Parameters<typeof requireAuth>[0];
const me = (req: Req) => requireAuth(req).user.id;
const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const num = (v: unknown) => (typeof v === "string" && v && Number.isFinite(Number(v)) ? Number(v) : undefined);
const oneOf = <T extends string>(v: unknown, ok: readonly T[]) => (typeof v === "string" && (ok as readonly string[]).includes(v) ? (v as T) : undefined);

/** The personal details: each optional, a blank text clears it. Checked and tidied by `studentDetails.ts`. */
const details = {
  phone: z.string().max(40).nullable().optional(),
  email: z.string().max(160).nullable().optional(),
  fatherPhone: z.string().max(40).nullable().optional(),
  motherPhone: z.string().max(40).nullable().optional(),
  bloodGroup: z.string().max(12).nullable().optional(),
  address: z.string().max(600).nullable().optional(),
  fatherName: z.string().max(200).nullable().optional(),
  dateOfBirth: z.string().max(40).nullable().optional(),
};
/**
 * Answers to the student fields, by field id: text, a number, yes/no, option ids; null clears.
 * What each field accepts is checked by @core `cleanValue` in the service.
 */
const fields = z.record(
  z.string().max(100),
  z.union([z.string().max(2000), z.number(), z.boolean(), z.array(z.string().max(100)).max(100), z.null()]),
).optional();
/** No roll number here, on purpose: the system makes it and it never changes. */
const student = z.object({
  name: z.string().max(200),
  sectionId: z.string().max(60),
  admissionYear: z.number().int().optional(),
  ...details,
  fields,
}).strict();
const change = z.object({ name: z.string().max(200), sectionId: z.string().max(60), ...details, fields }).partial().strict();
const row = z.object({
  // Only for loading students who already have a roll number (a list from before this system).
  rollNo: z.string().max(40).optional(),
  name: z.string().max(200),
  sectionId: z.string().max(60).optional(),
  stream: z.string().max(100).optional(),
  year: z.number().optional(),
  section: z.string().max(20).optional(),
  admissionYear: z.number().int().optional(),
  ...details,
  // Keys may be a field's name too: a sheet's extra columns, mapped by their heading.
  fields,
});
const many = z.object({ students: z.array(row).max(2000), allowSameName: z.boolean().optional() });
const status = z.object({
  status: z.enum(["ACTIVE", "LEFT", "PASSED_OUT"]),
  on: z.string().max(10).optional(),
  reason: z.string().max(300).optional(),
  sectionId: z.string().max(60).optional(),
});

/** Gated at the mount: reading needs `students.read`, anything else `students.manage`. */
export const studentsRouter = Router();

/** The filter in the query string, the same for the list and its count. */
const filterOf = (req: { query: Record<string, unknown> }) => ({
  streamCode: str(req.query.stream), year: num(req.query.year), sectionId: str(req.query.sectionId),
  section: str(req.query.section), admissionYear: num(req.query.admissionYear),
  q: str(req.query.q), status: oneOf(req.query.status, ["active", "left", "passed", "all"] as const),
  cf: list(req.query.cf),
});
/** A query value given once or repeated (`cf=a:1&cf=b:yes`), as a list. */
function list(v: unknown): string[] | undefined {
  const all = (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 200);
  return all.length ? all.slice(0, 50) : undefined;
}
// Phone numbers, email, parents' numbers, blood group and address: only for those allowed to see them.
const seesContacts = (req: Req) => requireAuth(req).permissions.has("students.contacts");

studentsRouter.get("/", h(async (req, res) => {
  res.json(await svc.list({
    ...filterOf(req), sort: oneOf(req.query.sort, ["roll", "name", "joined"] as const),
    limit: num(req.query.limit), before: str(req.query.before),
  }, { details: seesContacts(req) }));
}));

/** How many students the filter finds in all, for the line above the table. */
studentsRouter.get("/count", h(async (req, res) => res.json(await svc.count(filterOf(req), { details: seesContacts(req) }))));

studentsRouter.get("/where", h(async (_req, res) => res.json(await svc.whereTheyAre())));
/** The streams, years and class letters that exist: what the class pickers offer. */
/** The years students joined in, newest first: what the Joined filter offers. */
studentsRouter.get("/facets", h(async (_req, res) => res.json({ admissionYears: await svc.joinedYears() })));
studentsRouter.get("/classes", h(async (_req, res) => res.json(await svc.classes())));

studentsRouter.post("/", h(async (req, res) => res.status(201).json(await svc.create(me(req), body(student, req), { details: seesContacts(req) }))));
studentsRouter.post("/import", h(async (req, res) => {
  const b = body(many, req);
  res.json(await svc.importMany(me(req), b.students, { allowSameName: b.allowSameName, details: seesContacts(req) }));
}));
/** One student's profile: details, class history, whether a photo is on file (contacts and photo only with `students.contacts`). */
studentsRouter.get("/:id/profile", h(async (req, res) => res.json(await svc.profile(String(req.params.id), { details: seesContacts(req) }))));
studentsRouter.patch("/:id", h(async (req, res) => res.json(await svc.update(me(req), String(req.params.id), body(change, req), { details: seesContacts(req) }))));
/**
 * A student's photo is personal, like their phone: seeing or changing it needs
 * the contacts permission too (changing also needs students.manage, from the gate).
 * Sent as the raw picture, made small in the browser first.
 */
const contactsOnly = (req: Req) => {
  if (!seesContacts(req)) throw new ForbiddenError("Seeing or changing a student's photo needs the contacts permission");
};
const rawPhoto = express.raw({ type: () => true, limit: photoService.MAX_PHOTO_BYTES });
studentsRouter.get("/:id/photo", h(async (req, res) => {
  contactsOnly(req);
  const p = await photos.getPhoto(String(req.params.id));
  res.set({ "Content-Type": p.mime, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" });
  res.send(p.bytes);
}));
studentsRouter.put("/:id/photo", rawPhoto, h(async (req, res) => {
  contactsOnly(req);
  res.json(await photos.setPhoto(me(req), String(req.params.id), Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)));
}));
studentsRouter.delete("/:id/photo", h(async (req, res) => {
  contactsOnly(req);
  await photos.removePhoto(me(req), String(req.params.id));
  res.status(204).end();
}));
studentsRouter.post("/:id/status", h(async (req, res) => res.json(await svc.setStatus(me(req), String(req.params.id), body(status, req), { details: seesContacts(req) }))));
