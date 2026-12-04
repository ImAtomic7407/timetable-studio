import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { prisma } from "../db/client.js";

/**
 * Small photos for the phone (docs/superpowers/specs/2026-11-20-offline-app-design.md):
 * 96 x 96 JPEG at quality 60, about 3-5 KB each. Made once from the student's
 * photo and kept on disk under THUMB_DIR (default backend/data/thumbs, git
 * ignored), named by student id and the photo's own version, so a new photo
 * makes a new file and an old one is never served. The bytes of a thumbnail
 * never go into a log; who may fetch one is decided in services/pack.ts.
 */

export const THUMB_SIZE = 96;
const dirOf = () => process.env.THUMB_DIR ?? path.resolve(process.cwd(), "data", "thumbs");

/** The photo's version, the same text the class list carries. */
export const photoVersion = (updatedAt: Date) => updatedAt.getTime().toString(36);

/** A student's thumbnail and its version, or null when there is no photo (or it cannot be read). */
export async function thumbFor(studentId: string): Promise<{ v: string; jpeg: Buffer } | null> {
  const row = await prisma.studentPhoto.findUnique({ where: { studentId }, select: { updatedAt: true } });
  if (!row) return null;
  const v = photoVersion(row.updatedAt);
  const file = path.join(dirOf(), `${studentId}-${v}.jpg`);
  try {
    return { v, jpeg: await readFile(file) };
  } catch {
    // Not made yet.
  }
  const full = await prisma.studentPhoto.findUnique({ where: { studentId } });
  if (!full) return null;
  try {
    const jpeg = await sharp(Buffer.from(full.bytes), { failOn: "none" })
      .rotate()
      .resize(THUMB_SIZE, THUMB_SIZE, { fit: "cover", position: "attention" })
      .jpeg({ quality: 60, mozjpeg: true })
      .toBuffer();
    await mkdir(dirOf(), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, jpeg);
    await rename(tmp, file);
    return { v: photoVersion(full.updatedAt), jpeg };
  } catch {
    return null;
  }
}
