import { Router } from "express";
import * as subjectsService from "../../services/subjects.js";
import { subjectCreate, subjectUpdate } from "../../validation/schemas.js";
import { body, h } from "../util.js";
import { traced } from "../../log/trace.js";

const svc = traced("subjects", subjectsService);

export const subjectsRouter = Router();

subjectsRouter.get("/", h(async (req, res) => {
  const streamId = req.query.streamId as string | undefined;
  const year = req.query.year ? Number(req.query.year) : undefined;
  res.json(await svc.listSubjects({ streamId, year }));
}));
subjectsRouter.get("/:id", h(async (req, res) => res.json(await svc.getSubject(String(req.params.id)))));
subjectsRouter.post("/", h(async (req, res) => res.status(201).json(await svc.createSubject(body(subjectCreate, req)))));
subjectsRouter.patch("/:id", h(async (req, res) => res.json(await svc.updateSubject(String(req.params.id), body(subjectUpdate, req)))));
subjectsRouter.delete("/:id", h(async (req, res) => { await svc.deleteSubject(String(req.params.id)); res.status(204).end(); }));
