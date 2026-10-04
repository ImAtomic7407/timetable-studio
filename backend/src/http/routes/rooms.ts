import { Router } from "express";
import * as roomsService from "../../services/rooms.js";
import { roomCreate, roomUpdate } from "../../validation/schemas.js";
import { body, h } from "../util.js";
import type { RoomType } from "@prisma/client";
import { traced } from "../../log/trace.js";

const svc = traced("rooms", roomsService);

export const roomsRouter = Router();

roomsRouter.get("/", h(async (req, res) => res.json(await svc.listRooms({ type: req.query.type as RoomType | undefined }))));
roomsRouter.get("/:id", h(async (req, res) => res.json(await svc.getRoom(String(req.params.id)))));
roomsRouter.post("/", h(async (req, res) => res.status(201).json(await svc.createRoom(body(roomCreate, req)))));
roomsRouter.patch("/:id", h(async (req, res) => res.json(await svc.updateRoom(String(req.params.id), body(roomUpdate, req)))));
roomsRouter.delete("/:id", h(async (req, res) => { await svc.deleteRoom(String(req.params.id)); res.status(204).end(); }));
