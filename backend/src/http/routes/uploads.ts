import express, { Router } from "express";
import { MAX_FILE_BYTES, MAX_PREVIEW_BYTES } from "@core";
import * as uploadService from "../../services/uploads.js";
import { h } from "../util.js";
import { requireAuth } from "../middleware/auth.js";
import { traced } from "../../log/trace.js";

const svc = traced("uploads", uploadService);

type Req = Parameters<typeof requireAuth>[0];
const me = (req: Req) => requireAuth(req).user.id;
const param = (req: Req, k: string) => String(req.params[k]);
const bytes = (req: Req) => (Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));

/**
 * One file per request, as the raw body; its name rides in the query. The file
 * waits, owned by its sender, until a post (homework or material) takes it.
 * Mounted behind `homework.post` or `material.manage`, and `idempotent`, so a
 * phone's resent upload is kept once.
 */
export const uploadsRouter = Router();

/** `POST /api/uploads?name=Unit%203.pdf` with the file as the body. */
uploadsRouter.post("/", express.raw({ type: () => true, limit: MAX_FILE_BYTES }), h(async (req, res) => {
  const name = typeof req.query.name === "string" ? req.query.name : "";
  res.status(201).json(await svc.receiveUpload(me(req), name, bytes(req)));
}));

/** A picture's small copy, made on the device. The limit is loose so a too-big copy gets the plain sentence, not a bare 413. */
uploadsRouter.put("/:id/preview", express.raw({ type: () => true, limit: MAX_PREVIEW_BYTES * 2 }), h(async (req, res) => {
  await svc.setPreview(me(req), param(req, "id"), bytes(req));
  res.status(204).end();
}));

uploadsRouter.delete("/:id", h(async (req, res) => {
  await svc.dropUpload(me(req), param(req, "id"));
  res.status(204).end();
}));
