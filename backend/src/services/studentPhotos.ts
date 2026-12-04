import { prisma } from "../db/client.js";
import { recordAudit } from "./audit.js";
import { NotFoundError, ValidationError } from "./errors.js";

/**
 * Students' photos (docs/design-class-attendance.md, "The scan check"). The
 * teacher sees the photo each time a code is scanned, so a friend holding the
 * code is caught by eye. The office adds them; the browser makes them small
 * (about 400 px) before sending.
 *
 * Who may see a photo is decided by the route: staff with the students
 * permission, or the teacher of a class sheet the student is on
 * (classAttendance.photoForSheet). The bytes never go into a list, a log or
 * the audit.
 */

export const MAX_PHOTO_BYTES = 300 * 1024;

/** The picture kind from its first bytes; anything else is refused, whatever it is called. */
export function photoKind(bytes: Buffer): "image/jpeg" | "image/png" | "image/webp" | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (bytes.length >= 12 && bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  return null;
}

export type Photo = { bytes: Buffer; mime: string; updatedAt: Date };

/**
 * Nothing a student's photo ever was is thrown away: before a photo is replaced or
 * removed, the old one is copied into StudentPhotoArchive, which only grows and has
 * no route and no reader (not the pack, not teachers). Back it up with the database.
 */
async function archiveCurrent(actorUserId: string, studentId: string, reason: "replaced" | "removed"): Promise<void> {
  const old = await prisma.studentPhoto.findUnique({ where: { studentId } });
  if (!old) return;
  await prisma.studentPhotoArchive.create({
    data: { studentId, bytes: old.bytes, mime: old.mime, takenAt: old.updatedAt, archivedById: actorUserId, reason },
  });
}

export async function setPhoto(actorUserId: string, studentId: string, bytes: Buffer): Promise<{ updatedAt: string }> {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new ValidationError("Send the photo as a JPEG, PNG or WebP picture");
  if (bytes.length > MAX_PHOTO_BYTES) throw new ValidationError(`The photo is too big (${Math.round(MAX_PHOTO_BYTES / 1024)} KB at most)`);
  const mime = photoKind(bytes);
  if (!mime) throw new ValidationError("The photo must be a JPEG, PNG or WebP picture");
  const s = await prisma.student.findUnique({ where: { id: studentId }, select: { id: true, rollNo: true } });
  if (!s) throw new NotFoundError("Student", studentId);
  const data = { bytes: new Uint8Array(bytes), mime, updatedByUserId: actorUserId };
  await archiveCurrent(actorUserId, studentId, "replaced");
  const row = await prisma.studentPhoto.upsert({ where: { studentId }, create: { studentId, ...data }, update: data, select: { updatedAt: true } });
  await recordAudit({ action: "student.photo_set", actorUserId, targetType: "student", targetId: studentId, detail: { rollNo: s.rollNo } });
  return { updatedAt: row.updatedAt.toISOString() };
}

export async function removePhoto(actorUserId: string, studentId: string): Promise<void> {
  await archiveCurrent(actorUserId, studentId, "removed");
  const gone = await prisma.studentPhoto.deleteMany({ where: { studentId } });
  if (!gone.count) throw new NotFoundError("Photo of student", studentId);
  await recordAudit({ action: "student.photo_removed", actorUserId, targetType: "student", targetId: studentId });
}

export async function getPhoto(studentId: string): Promise<Photo> {
  const p = await prisma.studentPhoto.findUnique({ where: { studentId } });
  if (!p) throw new NotFoundError("Photo of student", studentId);
  return { bytes: Buffer.from(p.bytes), mime: p.mime, updatedAt: p.updatedAt };
}

/** Which of these students have a photo. */
export async function withPhotos(studentIds: string[]): Promise<Set<string>> {
  if (!studentIds.length) return new Set();
  const rows = await prisma.studentPhoto.findMany({ where: { studentId: { in: studentIds } }, select: { studentId: true } });
  return new Set(rows.map((r) => r.studentId));
}
