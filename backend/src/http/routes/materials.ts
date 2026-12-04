import express, { Router } from "express";
import { z } from "zod";
import * as materialService from "../../services/materials.js";
import * as uploadService from "../../services/uploads.js";
import { MAX_FILE_BYTES } from "../../services/materials.js";
import { body, h } from "../util.js";
import { requireAuth } from "../middleware/auth.js";
import { traced } from "../../log/trace.js";
import { sendFile, wantsPreview } from "../sendFile.js";

const svc = traced("materials", materialService);
const uploads = traced("uploads", uploadService);

type Req = Parameters<typeof requireAuth>[0];
const me = (req: Req) => requireAuth(req).user.id;
const param = (req: Req, k: string) => String(req.params[k]);
const query = (req: Req, k: string) => (typeof req.query[k] === "string" ? (req.query[k] as string) : undefined);

/** The service gives the exact refusals (10 files, caption length); this only keeps the shape sane. */
const files = z.array(z.object({
  uploadId: z.string().max(100).optional(),
  fileId: z.string().max(100).optional(),
  caption: z.string().max(1000).optional(),
  name: z.string().max(300).optional(),
})).max(50);

const fresh = z.object({
  title: z.string().max(200).optional(),
  note: z.string().max(1000).optional(),
  classIds: z.array(z.string().max(100)).max(100),
  files,
});

const change = z.object({
  title: z.string().max(200).optional(),
  note: z.string().max(1000).optional(),
  classIds: z.array(z.string().max(100)).max(100).optional(),
  files: files.optional(),
});

/** The old one-file share sends the file as the raw body; a JSON body (already read by the app's JSON reader) is the new share. */
const rawFile = express.raw({ type: (req) => !String(req.headers["content-type"] ?? "").includes("json"), limit: MAX_FILE_BYTES });

/** Mounted behind `material.manage` and `idempotent`: a teacher works on their own material only. */
export const materialsRouter = Router();

materialsRouter.get("/classes", h(async (req, res) => res.json(await svc.myClasses(me(req)))));
materialsRouter.get("/mine", h(async (req, res) => res.json(await svc.listMine(me(req)))));

/**
 * `POST /mine` with `{title, note, classIds, files: [{uploadId, caption}]}`: the
 * files were sent first to /api/uploads. The old way, `?name=&title=&note=&classes=a,b`
 * with one file as the body, still works (an older phone app's waiting share).
 */
materialsRouter.post("/mine", rawFile, h(async (req, res) => {
  if (!Buffer.isBuffer(req.body)) {
    res.status(201).json(await svc.create(me(req), body(fresh, req)));
    return;
  }
  const up = await uploads.receiveUpload(me(req), query(req, "name") ?? "", req.body);
  try {
    res.status(201).json(await svc.create(me(req), {
      title: query(req, "title"),
      note: query(req, "note"),
      classIds: (query(req, "classes") ?? "").split(",").filter(Boolean),
      files: [{ uploadId: up.id }],
    }));
  } catch (e) {
    await uploads.dropUpload(me(req), up.id).catch(() => undefined);
    throw e;
  }
}));

materialsRouter.patch("/mine/:id", h(async (req, res) => res.json(await svc.update(me(req), param(req, "id"), body(change, req)))));

materialsRouter.delete("/mine/:id", h(async (req, res) => {
  await svc.remove(me(req), param(req, "id"));
  res.status(204).end();
}));

/** The first file, where older screens look for it. */
materialsRouter.get("/mine/:id/file", h(async (req, res) => {
  sendFile(req, res, await svc.openFile(me(req), param(req, "id")), "private, no-cache");
}));

/** One file on it: `?inline=1` opens a PDF or picture in the page, `?preview=1` gives a picture's small copy. */
materialsRouter.get("/mine/:id/files/:fileId", h(async (req, res) => {
  const f = await svc.openFile(me(req), param(req, "id"), param(req, "fileId"), { preview: wantsPreview(req) });
  sendFile(req, res, f, "private, no-cache");
}));
