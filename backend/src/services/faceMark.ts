import { currentFaceKeyId } from "../auth/faceKey.js";
import { prisma } from "../db/client.js";
import { recordAudit } from "./audit.js";
import { AttendanceRefusedError, markArrival, teacherOnTimetable, type ScanResult } from "./attendance.js";
import { ServiceError, ValidationError } from "./errors.js";
import { decodeVector, getSettings, unpackTemplates, unseal, type Dtype } from "./face.js";
import { loginContext } from "./faceLogin.js";
import { LOGIN_DIMS, decide, looksCopied, scoreProbes, type Scored } from "./faceLoginCore.js";

/**
 * Marking a teacher in by face at the attendance desk (design:
 * docs/design-face-login.md, "Face at the Mark screen").
 *
 * The desk computer is already signed in by the person running it, so there is
 * no device key here: the browser sends 2 or 3 templates of the one face inside
 * the box, and this file compares them with every stored sign-in face. The best
 * must reach the sign-in similarity and beat the next person by the margin.
 * Nothing here returns or logs a template or a score to the caller.
 */

export const MIN_MARK_PROBES = 2;
export const MAX_MARK_PROBES = 3;
/** Face tries per desk account per minute: a teacher walks up every few seconds at most. */
const MAX_TRIES_PER_MINUTE = 40;
const MINUTE = 60 * 1000;

const NOT_RECOGNISED = "Not recognised. Show your card.";

export type FaceMarkInput = { modelVersion: string; dtype: Dtype; templates: string[] };

const tries = new Map<string, number[]>();

export function resetFaceMarkLimits() {
  tries.clear();
}

function overLimit(actorId: string, now: number): boolean {
  const recent = (tries.get(actorId) ?? []).filter((t) => now - t < MINUTE);
  recent.push(now);
  tries.set(actorId, recent);
  return recent.length > MAX_TRIES_PER_MINUTE;
}

function unavailable() {
  return new ServiceError("Face marking is not available right now. Show your card.", 503, "face_unavailable");
}

/** "test": the developer's own face, recognised and not stored. */
export type FaceMarkResult = ScanResult | (Omit<ScanResult, "outcome"> & { outcome: "test" });

export async function markByFace(input: FaceMarkInput, actorUserId: string, now = new Date()): Promise<FaceMarkResult> {
  const settings = await getSettings();
  if (settings.deskMarking === "card") {
    throw new AttendanceRefusedError("faces_off", "Teachers are marked by card here, not by face. Show your card.");
  }
  try {
    currentFaceKeyId();
  } catch {
    throw unavailable();
  }
  if (input.modelVersion !== settings.loginModelVersion) {
    throw new ValidationError("This page is out of date. Refresh it and try again.");
  }
  if (input.templates.length < MIN_MARK_PROBES || input.templates.length > MAX_MARK_PROBES) {
    throw new ValidationError(`Send ${MIN_MARK_PROBES} to ${MAX_MARK_PROBES} face templates`);
  }
  const probes = input.templates.map((t) => decodeVector(t, input.dtype, LOGIN_DIMS));
  if (overLimit(actorUserId, now.getTime())) {
    throw new ServiceError("Too many face tries in a minute. Wait a moment, or show your card.", 429, "face_rate_limited");
  }

  // Everyone with a face on file, not only teachers: the real person being in the
  // running keeps a look-alike teacher from being marked in their place.
  const rows = await prisma.faceLogin.findMany({
    where: { modelVersion: settings.loginModelVersion, revokedAt: null, templateCount: { gt: 0 }, user: { isActive: true } },
    include: { user: { include: { teacherAccount: true, role: true } } },
  });
  // Reads that repeat each other or a stored face were copied, not seen by the camera.
  let copied = looksCopied(probes);
  const scored: Scored[] = [];
  for (const row of copied ? [] : rows) {
    let stored: Float32Array[];
    try {
      stored = unpackTemplates(unseal(row.templates, loginContext(row.userId, row.modelVersion)));
    } catch {
      // A row that will not open (wrong key) never matches.
      continue;
    }
    if (looksCopied(probes, stored)) {
      copied = true;
      break;
    }
    scored.push({ userId: row.userId, score: scoreProbes(probes, stored) });
  }

  const winner = copied ? null : decide(scored, settings.loginSimilarity, settings.margin);
  if (!winner) {
    const best = scored.length ? Math.max(...scored.map((s) => s.score)) : null;
    await recordAudit({
      action: "face_mark_failed",
      actorUserId,
      detail: { reason: copied ? "copied" : scored.length ? "no_match" : "no_faces", ...(best === null ? {} : { best: Math.round(best * 100) / 100 }) },
    });
    throw new AttendanceRefusedError("face_unknown", NOT_RECOGNISED);
  }

  const user = rows.find((r) => r.userId === winner.userId)!.user;
  // The developer's own face is a test run: it says who was seen and stores nothing (no mark, no log entry).
  if (user.role.key === "dev") {
    return { outcome: "test", teacher: { key: "", name: user.name }, status: "on_time", arrivedAt: now.toISOString(), minutesLate: 0 };
  }
  const teacherId = user.teacherAccount?.teacherId;
  if (!teacherId) {
    throw new AttendanceRefusedError("not_a_teacher", `${user.name} is not a teacher, so there is nothing to mark.`);
  }
  const teacher = await teacherOnTimetable(teacherId, user.name);
  const score = Math.round(winner.score * 100) / 100;
  const out = await markArrival(
    { id: teacherId, key: teacher.id, name: teacher.name, person: user.name, accountActive: user.isActive },
    now,
    "FACE",
    { actorUserId, faceScore: score },
  );
  await recordAudit({ action: "face_mark", actorUserId, targetType: "user", targetId: user.id, detail: { score, outcome: out.outcome } });
  return out;
}
