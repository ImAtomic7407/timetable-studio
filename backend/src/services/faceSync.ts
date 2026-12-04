import { Prisma } from "@prisma/client";
import { prisma } from "../db/client.js";
import { ServiceError } from "./errors.js";
import { markArrival, teacherOnTimetable, type TeacherStatus } from "./attendance.js";
import { decodeVector, dimsOf, getSettings, pruneTombstones, sealContext, unpackTemplates, unseal, type Dtype, type FaceSettingsView } from "./face.js";
import { decide, looksCopied, scoreProbes, type Scored } from "./faceLoginCore.js";
import type { FaceDeviceRow } from "./faceDevices.js";
import { log } from "../log/logger.js";

/**
 * What a registered kiosk does with the server: ask for the time and settings
 * (sync), and send the faces it saw (sightings). Both are reached only with a
 * kiosk token (http/routes/face.ts), never with a person's session.
 *
 * A kiosk keeps NO teacher's fingerprints. It sends the fingerprints it made
 * from the face in front of it, with its live-person result, and the server
 * decides who that is against the sealed library. A stolen kiosk or kiosk
 * token gives away nobody's face, and cannot mark anyone by naming them.
 * Offline, the kiosk queues what it saw and sends it when the network is back.
 */

// ---- Sync -------------------------------------------------------------------------

export type SyncResult = {
  /** The kiosk anchors its clock to this, for sightings it sends later. */
  serverNow: string;
  settings: FaceSettingsView;
};

/** The time and the settings. No fingerprint ever leaves the server here. */
export async function sync(device: FaceDeviceRow, modelVersion: string | undefined, now = new Date()): Promise<SyncResult> {
  const settings = await getSettings();
  await pruneTombstones(now);
  await prisma.faceDevice.update({
    where: { id: device.id },
    data: { lastSyncAt: now, lastSeenAt: now, ...(modelVersion ? { modelVersion } : {}) },
  });
  return { serverNow: now.toISOString(), settings };
}

// ---- Sightings ------------------------------------------------------------------------

export const MIN_SIGHTING_PROBES = 2;
export const MAX_SIGHTING_PROBES = 5;
/** The kiosk's live-person check must reach this (0 to 1) when `livenessRequired` is on. */
export const LIVE_MIN = 0.5;

export type SightingInput = {
  /** The kiosk's own UUID for this sighting; a repeat is recognised and changes nothing. */
  id: string;
  /** When the kiosk saw them: its sync anchor plus elapsed time, or its own clock (then `clockFromKiosk`). */
  at: Date;
  modelVersion: string;
  dtype: Dtype;
  /** The fingerprints the kiosk made from the one face it followed, 2 to 5 frames. */
  probes: string[];
  /** The kiosk's live-person check, 0 (a photo or a screen) to 1 (a live face). */
  liveness?: number | null;
  clockFromKiosk?: boolean;
};

export type SightingOutcome = {
  id: string;
  result: "marked" | "already" | "refused" | "error";
  /** A refusal's reason code, e.g. not_live, not_recognised, account_off, not_on_timetable. */
  reason?: string;
  message?: string;
  /** This id was seen before; nothing was done again. */
  repeat?: boolean;
  /** The time sent could not be trusted, so the time it arrived was used. */
  timeClamped?: boolean;
  teacher?: { key: string; name: string };
  status?: TeacherStatus;
  arrivedAt?: string | null;
  minutesLate?: number;
};

class SightingRefused extends Error {
  constructor(readonly reason: string, message: string) {
    super(message);
  }
}

const NOT_LIVE = "This did not look like a live face. Use the card.";

/**
 * A batch of sightings from one kiosk. Each is handled on its own: one refused
 * or broken item never fails the rest. Each id is kept, so a batch sent again
 * (the kiosk never heard the answer) cannot mark anyone twice, nor bring back a
 * mark the registrar has since cleared.
 */
export async function sightings(device: FaceDeviceRow, items: SightingInput[], now = new Date()): Promise<{ results: SightingOutcome[]; marked: number }> {
  const settings = await getSettings();
  const results: SightingOutcome[] = [];
  for (const item of items) results.push(await oneSighting(device, item, settings, now));
  return { results, marked: results.filter((r) => r.result === "marked").length };
}

/** Who the probes belong to, decided here against every registered teacher's sealed faces. */
async function identify(item: SightingInput, settings: FaceSettingsView): Promise<{ teacherId: string; score: number; margin: number }> {
  if (settings.livenessRequired && (item.liveness == null || item.liveness < LIVE_MIN)) {
    throw new SightingRefused("not_live", NOT_LIVE);
  }
  if (item.probes.length < MIN_SIGHTING_PROBES || item.probes.length > MAX_SIGHTING_PROBES) {
    throw new SightingRefused("bad_face", `Send ${MIN_SIGHTING_PROBES} to ${MAX_SIGHTING_PROBES} fingerprints of the one face.`);
  }
  const dims = dimsOf(item.probes[0], item.dtype);
  if (!dims) throw new SightingRefused("bad_face", "These fingerprints are not a size this server knows.");
  const probes = item.probes.map((t) => decodeVector(t, item.dtype, dims));
  if (looksCopied(probes)) throw new SightingRefused("not_live", NOT_LIVE);

  const rows = await prisma.faceEnrolment.findMany({
    where: { subjectType: "TEACHER", modelVersion: item.modelVersion, revokedAt: null, templateCount: { gt: 0 } },
    select: { subjectType: true, subjectId: true, modelVersion: true, templates: true },
  });
  const scored: Scored[] = [];
  for (const r of rows) {
    let stored: Float32Array[];
    try {
      stored = unpackTemplates(unseal(r.templates, sealContext(r.subjectType, r.subjectId, r.modelVersion)));
    } catch {
      continue; // A row that will not open (wrong key) never matches.
    }
    if (stored[0]?.length !== dims) continue;
    if (looksCopied(probes, stored)) throw new SightingRefused("not_live", NOT_LIVE);
    scored.push({ userId: r.subjectId, score: scoreProbes(probes, stored) });
  }
  const winner = decide(scored, settings.similarity, settings.margin);
  if (!winner) throw new SightingRefused("not_recognised", "Not recognised. Use the card.");
  const second = Math.max(-1, ...scored.filter((x) => x !== winner).map((x) => x.score));
  return { teacherId: winner.userId, score: winner.score, margin: Math.min(2, winner.score - second) };
}

async function oneSighting(device: FaceDeviceRow, item: SightingInput, settings: FaceSettingsView, now: Date): Promise<SightingOutcome> {
  // Claim the id first: a second copy of this sighting, now or later, stops here.
  // Who it was is filled in once the server has decided.
  try {
    await prisma.faceSighting.create({
      data: {
        id: item.id,
        deviceId: device.id,
        subjectId: "",
        at: item.at,
        score: 0,
        margin: 0,
        liveness: item.liveness ?? null,
        clockFromKiosk: !!item.clockFromKiosk,
        result: "pending",
      },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      const seen = await prisma.faceSighting.findUnique({ where: { id: item.id } });
      const [result, reason] = (seen?.result ?? "already").split(":");
      return {
        id: item.id,
        result: result === "marked" || result === "refused" ? result : "already",
        ...(reason ? { reason } : {}),
        repeat: true,
      };
    }
    throw err;
  }

  // The clock anchor: a time is believed only if it falls after this kiosk's
  // last sync and is not later than now; otherwise the time it arrived is used.
  const lastSync = device.lastSyncAt?.getTime();
  const believable = lastSync !== undefined && item.at.getTime() >= lastSync && item.at.getTime() <= now.getTime();
  const at = believable ? item.at : now;
  const timeClamped = !believable;

  let outcome: SightingOutcome;
  try {
    const match = await identify(item, settings);
    const teacher = await prisma.teacher.findUnique({
      where: { id: match.teacherId },
      select: { id: true, name: true, account: { select: { user: { select: { isActive: true, name: true } } } } },
    });
    await prisma.faceSighting.update({
      where: { id: item.id },
      data: { subjectId: match.teacherId, teacherId: teacher?.id ?? null, score: match.score, margin: match.margin },
    });
    if (!teacher) throw new SightingRefused("unknown_teacher", "This teacher is no longer on the staff list.");
    const person = teacher.account?.user.name ?? teacher.name;
    const tt = await teacherOnTimetable(teacher.id, person);
    const mark = await markArrival(
      { id: teacher.id, key: tt.id, name: tt.name, person, accountActive: teacher.account ? teacher.account.user.isActive : true },
      at,
      "FACE",
      { faceScore: Math.round(match.score * 100) / 100, deviceId: device.id, timeFromKiosk: !!item.clockFromKiosk },
    );
    outcome = {
      id: item.id,
      result: mark.outcome,
      timeClamped,
      teacher: mark.teacher,
      status: mark.status,
      arrivedAt: mark.arrivedAt,
      minutesLate: mark.minutesLate,
    };
  } catch (err) {
    if (err instanceof SightingRefused || (err instanceof ServiceError && err.status < 500)) {
      const reason = err instanceof SightingRefused ? err.reason : (err as ServiceError).code;
      outcome = { id: item.id, result: "refused", reason, message: err.message, timeClamped };
    } else {
      // Something broke: forget the id so the kiosk's retry is handled afresh.
      log.error("face.sighting_failed", "A face sighting could not be handled", err, { sighting: item.id, kiosk: device.id });
      await prisma.faceSighting.delete({ where: { id: item.id } }).catch(() => undefined);
      return { id: item.id, result: "error", message: "Could not be handled now; send it again later." };
    }
  }
  await prisma.faceSighting.update({
    where: { id: item.id },
    data: { result: outcome.result === "refused" ? `refused:${outcome.reason}` : outcome.result },
  });
  return outcome;
}

// ---- Accuracy ---------------------------------------------------------------------------

/** Counts behind the Accuracy check: what kiosks saw and did over the last `days`. */
export async function accuracy(days = 7, now = new Date()) {
  const span = Math.min(Math.max(Math.round(days), 1), 90);
  const from = new Date(now.getTime() - span * 24 * 60 * 60 * 1000);
  const rows = await prisma.faceSighting.findMany({
    where: { receivedAt: { gte: from } },
    select: { deviceId: true, result: true, score: true, margin: true, clockFromKiosk: true },
  });
  const byResult: Record<string, number> = {};
  const byDevice: Record<string, { total: number; marked: number; refused: number }> = {};
  for (const r of rows) {
    byResult[r.result] = (byResult[r.result] ?? 0) + 1;
    const d = (byDevice[r.deviceId] ??= { total: 0, marked: 0, refused: 0 });
    d.total++;
    if (r.result === "marked") d.marked++;
    if (r.result.startsWith("refused")) d.refused++;
  }
  const sorted = (xs: number[]) => [...xs].sort((a, b) => a - b);
  const median = (xs: number[]) => (xs.length ? sorted(xs)[Math.floor(xs.length / 2)] : null);
  const low = (xs: number[]) => (xs.length ? sorted(xs)[Math.floor(xs.length * 0.05)] : null);
  const scores = rows.map((r) => r.score);
  const margins = rows.map((r) => r.margin);
  const marks = await prisma.attendanceMark.count({ where: { method: "FACE", createdAt: { gte: from } } });
  return {
    days: span,
    sightings: rows.length,
    byResult,
    byKiosk: byDevice,
    faceMarks: marks,
    kioskClock: rows.filter((r) => r.clockFromKiosk).length,
    score: { median: median(scores), low5: low(scores) },
    margin: { median: median(margins), low5: low(margins) },
    settings: await getSettings(),
  };
}
