import { Router } from "express";
import { z } from "zod";
import * as faceCore from "../../services/face.js";
import * as enrolmentService from "../../services/faceEnrolments.js";
import * as deviceService from "../../services/faceDevices.js";
import * as syncService from "../../services/faceSync.js";
import * as cover from "../../services/cover.js";
import { localDate } from "../../services/attendance.js";
import { body, h } from "../util.js";
import { requireAuth, requirePermission } from "../middleware/auth.js";
import { deviceOf, requireDevice, requireDeviceHeader } from "../middleware/faceDevice.js";
import { traced } from "../../log/trace.js";

// Fingerprints are never written to the log: the enrolment input and the faces a kiosk saw are hidden.
const enrolments = traced("face", enrolmentService, { secretArgs: { putEnrolment: [1] } });
const devices = traced("face", deviceService, { secretArgs: { deviceForToken: [0] } });
const kiosk = traced("face", syncService, { secretArgs: { sightings: [1] } });
const core = traced("face", faceCore);

const enrolBody = z.object({
  modelVersion: z.string().trim().min(1).max(64),
  dtype: z.enum(["f16", "f32"]),
  templates: z.array(z.string().min(1).max(4096)).min(1).max(faceCore.MAX_TEMPLATES),
  quality: z.number().min(0).max(1),
  noticeVersion: z.string().trim().min(1).max(32),
});
const deviceBody = z.object({ name: z.string().trim().min(1).max(80) });
const settingsBody = z
  .object({
    similarity: z.number(),
    margin: z.number(),
    framesNeeded: z.number().int(),
    framesWindow: z.number().int(),
    livenessRequired: z.boolean(),
    libraryDays: z.number().int(),
    modelVersion: z.string().trim().max(64),
    noticeVersion: z.string().trim().min(1).max(32),
    loginSimilarity: z.number(),
    loginModelVersion: z.string().trim().min(1).max(64),
    deskMarking: z.enum(["card", "face", "card_or_face"]),
  })
  .partial()
  .strict();
const sightingsBody = z.object({
  sightings: z
    .array(
      z.object({
        id: z.uuid(),
        at: z.iso.datetime({ offset: true }),
        modelVersion: z.string().trim().min(1).max(64),
        dtype: z.enum(["f16", "f32"]),
        probes: z.array(z.string().min(1).max(4096)).min(syncService.MIN_SIGHTING_PROBES).max(syncService.MAX_SIGHTING_PROBES),
        liveness: z.number().min(0).max(1).nullable().optional(),
        clockFromKiosk: z.boolean().optional(),
      }),
    )
    .min(1)
    // Ten faces of five 512-number fingerprints stay under the 100 KB body limit; a kiosk sends a long queue in turns.
    .max(10),
});

/** The real person acting, even while a dev is signed in as someone else. */
const actor = (req: Parameters<typeof requireAuth>[0]) => {
  const auth = requireAuth(req);
  return auth.session.actorUserId ?? auth.user.id;
};

/**
 * Kiosk routes: a kiosk token (Bearer), never a person's session. Mounted at
 * /api/face BEFORE `authenticate`; any other path falls through to faceRouter.
 */
export const faceDeviceRouter = Router();

faceDeviceRouter.get("/sync", requireDevice, h(async (req, res) => {
  const model = typeof req.query.model === "string" && req.query.model.trim() ? req.query.model.trim().slice(0, 64) : undefined;
  res.json(await kiosk.sync(deviceOf(req), model));
}));

faceDeviceRouter.post("/sightings", requireDevice, h(async (req, res) => {
  const input = body(sightingsBody, req);
  const now = new Date();
  const out = await kiosk.sightings(
    deviceOf(req),
    input.sightings.map((s) => ({ ...s, at: new Date(s.at) })),
    now,
  );
  // As with a card: a teacher marked in gets back the classes someone was covering for them.
  if (out.marked) await cover.releaseOnArrival(localDate(now), now, undefined);
  res.json(out);
}));

/** Staff routes, behind a session. Each route names its own permission. */
export const faceRouter = Router();

faceRouter.get("/status", requirePermission("face.enrol"), h(async (_req, res) => res.json(await enrolments.status())));

faceRouter.get("/accuracy", requirePermission("face.enrol"), h(async (req, res) => {
  const days = typeof req.query.days === "string" ? Number(req.query.days) : 7;
  res.json(await kiosk.accuracy(Number.isFinite(days) ? days : 7));
}));

faceRouter.put(
  "/enrolments/teacher/:teacherId",
  requirePermission("face.enrol"),
  requireDeviceHeader,
  h(async (req, res) => {
    const input = body(enrolBody, req);
    res.json(await enrolments.putEnrolment(String(req.params.teacherId), input, { userId: actor(req), deviceId: deviceOf(req).id }));
  }),
);

faceRouter.delete("/enrolments/teacher/:teacherId", requirePermission("face.enrol"), h(async (req, res) => {
  const why = req.query.why === "withdrawn" ? "withdrawn" : "removed";
  res.json(await enrolments.revokeEnrolment(String(req.params.teacherId), why, { userId: actor(req) }));
}));

faceRouter.post("/devices", requirePermission("face.manage"), h(async (req, res) =>
  res.status(201).json(await devices.registerDevice(body(deviceBody, req).name, actor(req)))));

faceRouter.delete("/devices/:id", requirePermission("face.manage"), h(async (req, res) =>
  res.json(await devices.revokeDevice(String(req.params.id), actor(req)))));

faceRouter.get("/settings", requirePermission("face.enrol"), h(async (_req, res) => res.json(await core.getSettings())));

faceRouter.patch("/settings", requirePermission("face.manage"), h(async (req, res) =>
  res.json(await core.patchSettings(body(settingsBody, req), actor(req)))));
