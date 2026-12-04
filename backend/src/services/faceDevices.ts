import { prisma } from "../db/client.js";
import { generateToken, hashToken } from "../auth/tokens.js";
import { recordAudit } from "./audit.js";
import { NotFoundError, UnauthorizedError, ValidationError } from "./errors.js";

/**
 * Face attendance computers (kiosks). Registering one returns a random token
 * once; only its SHA-256 hash is kept. The kiosk sends it as a bearer token on
 * its own routes (sync, sightings) and as `X-Face-Device` while staff enrol.
 */

export async function registerDevice(name: string, actorUserId?: string) {
  const clean = name.trim();
  if (!clean || clean.length > 80) throw new ValidationError("Give the computer a name of 1 to 80 characters");
  const token = generateToken();
  const device = await prisma.faceDevice.create({ data: { name: clean, tokenHash: hashToken(token) } });
  await recordAudit({ action: "face.device_add", actorUserId, targetType: "face_device", targetId: device.id, detail: { name: clean } });
  return { device: { id: device.id, name: device.name, createdAt: device.createdAt.toISOString() }, token };
}

export async function revokeDevice(id: string, actorUserId?: string) {
  const device = await prisma.faceDevice.findUnique({ where: { id } });
  if (!device) throw new NotFoundError("Face attendance computer", id);
  if (!device.revokedAt) await prisma.faceDevice.update({ where: { id }, data: { revokedAt: new Date() } });
  await recordAudit({ action: "face.device_revoke", actorUserId, targetType: "face_device", targetId: id, detail: { name: device.name } });
  return { id, revoked: true };
}

export type FaceDeviceRow = Awaited<ReturnType<typeof prisma.faceDevice.findUniqueOrThrow>>;

/** The registered, not removed, kiosk holding this token; notes that it was seen. */
export async function deviceForToken(token: string, now = new Date()): Promise<FaceDeviceRow> {
  const device = await prisma.faceDevice.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!device || device.revokedAt) {
    throw new UnauthorizedError("This computer is not registered for face attendance, or it was removed. Register it again.");
  }
  return prisma.faceDevice.update({ where: { id: device.id }, data: { lastSeenAt: now } });
}
