import { Router } from "express";
import * as streamsService from "../../services/streams.js";
import { streamCreate, streamUpdate } from "../../validation/schemas.js";
import { body, h } from "../util.js";
import { traced } from "../../log/trace.js";

const svc = traced("streams", streamsService);

export const streamsRouter = Router();

streamsRouter.get("/", h(async (_req, res) => res.json(await svc.listStreams())));
streamsRouter.get("/:id", h(async (req, res) => res.json(await svc.getStream(String(req.params.id)))));
streamsRouter.post("/", h(async (req, res) => res.status(201).json(await svc.createStream(body(streamCreate, req)))));
streamsRouter.patch("/:id", h(async (req, res) => res.json(await svc.updateStream(String(req.params.id), body(streamUpdate, req)))));
streamsRouter.delete("/:id", h(async (req, res) => { await svc.deleteStream(String(req.params.id)); res.status(204).end(); }));
