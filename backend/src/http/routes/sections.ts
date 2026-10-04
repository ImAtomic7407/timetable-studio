import { Router } from "express";
import * as sectionsService from "../../services/sections.js";
import { sectionCreate, sectionUpdate } from "../../validation/schemas.js";
import { body, h } from "../util.js";
import { traced } from "../../log/trace.js";

const svc = traced("sections", sectionsService);

export const sectionsRouter = Router();

sectionsRouter.get("/", h(async (req, res) => {
  const streamId = req.query.streamId as string | undefined;
  const yearNumber = req.query.yearNumber ? Number(req.query.yearNumber) : undefined;
  res.json(await svc.listSections({ streamId, yearNumber }));
}));
sectionsRouter.get("/:id", h(async (req, res) => res.json(await svc.getSection(String(req.params.id)))));
sectionsRouter.post("/", h(async (req, res) => res.status(201).json(await svc.createSection(body(sectionCreate, req)))));
sectionsRouter.patch("/:id", h(async (req, res) => res.json(await svc.updateSection(String(req.params.id), body(sectionUpdate, req)))));
sectionsRouter.delete("/:id", h(async (req, res) => { await svc.deleteSection(String(req.params.id)); res.status(204).end(); }));
