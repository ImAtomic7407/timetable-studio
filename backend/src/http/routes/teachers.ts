import { Router } from "express";
import * as teachersService from "../../services/teachers.js";
import {
  teacherCreate, teacherUpdate, specializationSet, streamAssign, availabilityCreate,
} from "../../validation/schemas.js";
import { body, h } from "../util.js";
import { traced } from "../../log/trace.js";

const svc = traced("teachers", teachersService);

export const teachersRouter = Router();

teachersRouter.get("/", h(async (_req, res) => res.json(await svc.listTeachers())));
teachersRouter.get("/:id", h(async (req, res) => res.json(await svc.getTeacher(String(req.params.id)))));
teachersRouter.post("/", h(async (req, res) => res.status(201).json(await svc.createTeacher(body(teacherCreate, req)))));
teachersRouter.patch("/:id", h(async (req, res) => res.json(await svc.updateTeacher(String(req.params.id), body(teacherUpdate, req)))));
teachersRouter.delete("/:id", h(async (req, res) => { await svc.deleteTeacher(String(req.params.id)); res.status(204).end(); }));

// specializations
teachersRouter.put("/:id/specializations", h(async (req, res) => {
  const { subjectId, tier } = body(specializationSet, req);
  res.json(await svc.setSpecialization(String(req.params.id), subjectId, tier));
}));
teachersRouter.delete("/:id/specializations/:subjectId", h(async (req, res) => {
  await svc.removeSpecialization(String(req.params.id), String(req.params.subjectId));
  res.status(204).end();
}));

// stream assignments
teachersRouter.put("/:id/streams", h(async (req, res) => {
  const { streamId, isPrimary } = body(streamAssign, req);
  res.json(await svc.assignStream(String(req.params.id), streamId, isPrimary));
}));
teachersRouter.delete("/:id/streams/:streamId", h(async (req, res) => {
  await svc.unassignStream(String(req.params.id), String(req.params.streamId));
  res.status(204).end();
}));

// availability blocks
teachersRouter.post("/:id/availability", h(async (req, res) => {
  res.status(201).json(await svc.addAvailabilityBlock(String(req.params.id), body(availabilityCreate, req)));
}));
teachersRouter.delete("/availability/:blockId", h(async (req, res) => {
  await svc.removeAvailabilityBlock(String(req.params.blockId));
  res.status(204).end();
}));
