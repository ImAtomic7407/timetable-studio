import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { Prisma } from "@prisma/client";
import {
  FILE_KINDS, MAX_CAPTION, MAX_FILE_BYTES, MAX_FILES_PER_POST, MAX_PREVIEW_BYTES, cleanFileName, kindOf,
} from "@core";
import { prisma } from "../db/client.js";
import { ConflictError, ServiceError, ValidationError } from "./errors.js";
import { checkContent, isJpeg } from "./fileCheck.js";
import { slidingLimit } from "./slidingLimit.js";
import { log } from "../log/logger.js";

/**
 * Files teachers put on homework and study material, in two steps:
 *  1. `receiveUpload` keeps one checked file, owned by its sender and on no post yet;
 *  2. the post (material or homework) takes its sender's waiting files with
 *     `linkFiles`, inside the post's own transaction, so a refused post takes none.
 * Bytes live on disk (MATERIAL_DIR), never in the database. A file still on a
 * post is never deleted; `sweepFiles` lets go of the rest (rules on sweepFiles).
 * Design: docs/superpowers/specs/2026-11-25-drive-upload-design.md.
 */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** A file nobody put on a post is let go after this long. */
export const UNATTACHED_KEEP_MS = DAY;
/** A file taken off its post (or whose post went) is kept this long, for undo. */
export const REMOVED_KEEP_MS = 30 * DAY;
/** Files sent but not yet posted, per account. */
export const MAX_WAITING_BYTES = 500 * 1024 * 1024;

export const uploadLimit = slidingLimit([{ ms: HOUR, max: 60 }], "Too many files this hour. Wait a little and try again.");

const dir = () => path.resolve(process.env.MATERIAL_DIR ?? path.join(process.cwd(), "data", "materials"));
const fileAt = (storedName: string) => path.join(dir(), path.basename(storedName));
const previewNameFor = (id: string) => `${id}.preview.jpg`;

export type FileOut = { id: string; name: string; kind: string; mimeType: string; sizeBytes: number; caption: string; hasPreview: boolean };
export type UploadOut = Omit<FileOut, "caption">;
/** One file on a post: a new upload (`uploadId`) or one already on it (`fileId`). */
export type FileRef = { uploadId?: string; fileId?: string; caption?: string; name?: string };
export type LinkedFile = { fileId: string; caption: string; position: number };
type Tx = Prisma.TransactionClient;

type Row = { id: string; fileName: string; kind: string; mimeType: string; sizeBytes: number; previewName: string | null };

export function toUpload(f: Row): UploadOut {
  return { id: f.id, name: f.fileName, kind: f.kind, mimeType: f.mimeType, sizeBytes: f.sizeBytes, hasPreview: f.previewName !== null };
}
export const toFileOut = (f: Row, caption: string): FileOut => ({ ...toUpload(f), caption });

const notFound = () => new ServiceError("File not found", 404, "not_found");
const onAPost = () => new ConflictError("That file is already on a post");

/** Name, size and contents checked; the words thrown are the ones to show. */
export function checkFile(rawName: string, data: Buffer) {
  let name: string;
  try {
    name = cleanFileName(rawName);
  } catch (e) {
    throw new ValidationError((e as Error).message);
  }
  if (!data.length) throw new ValidationError("The file is empty");
  if (data.length > MAX_FILE_BYTES) throw new ValidationError(`The file is too big (${Math.round(MAX_FILE_BYTES / 1048576)} MB at most)`);
  checkContent(name, data);
  const kind = kindOf(name)!;
  return { fileName: name, kind, mimeType: FILE_KINDS[kind].mime };
}

/** Keeps one checked file for `userId`, on no post yet. */
export async function receiveUpload(userId: string, rawName: string, data: Buffer, now = new Date()): Promise<UploadOut> {
  uploadLimit.check(userId, now.getTime());
  const file = checkFile(rawName, data);
  const waiting = await prisma.storedFile.aggregate({ where: { ownerUserId: userId, attachedAt: null }, _sum: { sizeBytes: true } });
  if ((waiting._sum.sizeBytes ?? 0) + data.length > MAX_WAITING_BYTES) {
    throw new ServiceError("Too many files waiting to be posted. Post them or take some off first.", 429, "too_many_waiting");
  }
  const id = randomUUID();
  await mkdir(dir(), { recursive: true });
  await writeFile(fileAt(id), data);
  try {
    const row = await prisma.storedFile.create({
      data: {
        id, ownerUserId: userId, ...file, sizeBytes: data.length, storedName: id,
        sha256: createHash("sha256").update(data).digest("hex"), createdAt: now,
      },
    });
    return toUpload(row);
  } catch (e) {
    await rm(fileAt(id), { force: true });
    throw e;
  }
}

/** A picture's small copy (JPEG, made on the sender's device), on the sender's own waiting picture. */
export async function setPreview(userId: string, uploadId: string, jpeg: Buffer): Promise<void> {
  const row = await prisma.storedFile.findFirst({ where: { id: uploadId, ownerUserId: userId, attachedAt: null } });
  if (!row) throw notFound();
  if (!FILE_KINDS[row.kind]?.picture) throw new ValidationError("Only a picture has a small copy");
  if (!jpeg.length || !isJpeg(jpeg)) throw new ValidationError("The small copy must be a JPG");
  if (jpeg.length > MAX_PREVIEW_BYTES) throw new ValidationError(`The small copy is too big (${MAX_PREVIEW_BYTES / 1024} KB at most)`);
  const previewName = previewNameFor(row.id);
  await writeFile(fileAt(previewName), jpeg);
  await prisma.storedFile.update({ where: { id: row.id }, data: { previewName } });
}

const notLinked = { materials: { none: {} }, homework: { none: {} } } satisfies Prisma.StoredFileWhereInput;

/** Takes back the sender's own file before it is on a post. */
export async function dropUpload(userId: string, uploadId: string): Promise<void> {
  const row = await prisma.storedFile.findFirst({ where: { id: uploadId, ownerUserId: userId } });
  if (!row) throw notFound();
  const { count } = await prisma.storedFile.deleteMany({ where: { id: row.id, ownerUserId: userId, attachedAt: null, ...notLinked } });
  if (count !== 1) throw onAPost();
  await removeBytes(row);
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/g;

function cleanCaption(raw: unknown): string {
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") throw new ValidationError("A caption must be text");
  const c = raw.replace(CONTROL, "").trim();
  if (c.length > MAX_CAPTION) throw new ValidationError(`The caption is too long (${MAX_CAPTION} letters at most)`);
  return c;
}

/** A new name for a file on a post, cleaned like an upload's; null = keep the name. */
function cleanRename(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") throw new ValidationError("A file name must be text");
  try {
    return cleanFileName(raw);
  } catch (e) {
    throw new ValidationError((e as Error).message);
  }
}

/**
 * The files a post will hold, in this order. New uploads must be the sender's
 * own and on no post; `fileId`s must already be on this post (`current`). Files
 * on the post but not listed are let go (kept 30 days). Run inside the post's
 * transaction: any refusal throws and nothing is taken. The caller writes the
 * returned rows as the post's file list.
 */
export async function linkFiles(tx: Tx, userId: string, refs: FileRef[], current: { fileId: string }[], now = new Date()): Promise<LinkedFile[]> {
  if (!Array.isArray(refs)) throw new ValidationError("Send the files as a list");
  if (refs.length > MAX_FILES_PER_POST) throw new ValidationError(`Only ${MAX_FILES_PER_POST} files per post`);
  const onPost = new Set(current.map((c) => c.fileId));
  const wanted = refs.map((r) => {
    const up = typeof r?.uploadId === "string" && r.uploadId ? r.uploadId : null;
    const kept = typeof r?.fileId === "string" && r.fileId ? r.fileId : null;
    if ((up === null) === (kept === null)) throw new ValidationError("Each file needs either a new upload or a file already on the post");
    return { id: (up ?? kept)!, isNew: up !== null, caption: cleanCaption(r.caption), name: cleanRename(r.name) };
  });
  if (new Set(wanted.map((w) => w.id)).size !== wanted.length) throw new ValidationError("The same file is listed twice");
  for (const w of wanted) if (!w.isNew && !onPost.has(w.id)) throw notFound();

  for (const w of wanted.filter((x) => x.isNew)) {
    // Claimed with a guard, so two posts sent at once can't both take one file.
    const { count } = await tx.storedFile.updateMany({ where: { id: w.id, ownerUserId: userId, attachedAt: null }, data: { attachedAt: now } });
    if (count === 1) continue;
    const mine = await tx.storedFile.findFirst({ where: { id: w.id, ownerUserId: userId }, select: { id: true } });
    throw mine ? onAPost() : notFound();
  }
  // Only now are all files known to be the sender's or on this post. A new name
  // keeps the file's type: the type decided how its bytes were checked.
  const renamed = wanted.filter((w) => w.name !== null);
  if (renamed.length) {
    const rows = await tx.storedFile.findMany({ where: { id: { in: renamed.map((w) => w.id) } }, select: { id: true, kind: true, fileName: true } });
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const w of renamed) {
      const row = byId.get(w.id);
      if (!row) throw notFound();
      if (kindOf(w.name!) !== row.kind) throw new ValidationError(`Keep the file's type (.${row.fileName.split(".").pop()})`);
    }
    for (const w of renamed) {
      if (w.name !== byId.get(w.id)!.fileName) await tx.storedFile.update({ where: { id: w.id }, data: { fileName: w.name! } });
    }
  }
  const listed = new Set(wanted.map((w) => w.id));
  await releaseFiles(tx, [...onPost].filter((id) => !listed.has(id)), now);
  return wanted.map((w, position) => ({ fileId: w.id, caption: w.caption, position }));
}

/** Files taken off a post: kept 30 days from `now`, then the sweep lets them go. */
export async function releaseFiles(tx: Tx, fileIds: string[], now = new Date()): Promise<void> {
  if (!fileIds.length) return;
  await tx.storedFile.updateMany({ where: { id: { in: fileIds }, removedAt: null }, data: { removedAt: now } });
}

/** Rows (with names) for these file ids, keyed by id. */
export async function filesById(ids: string[], db: Tx | typeof prisma = prisma): Promise<Map<string, Row>> {
  if (!ids.length) return new Map();
  const rows = await db.storedFile.findMany({ where: { id: { in: ids } } });
  return new Map(rows.map((r) => [r.id, r]));
}

/** The bytes of a stored file (or its small copy). Who may read it is the caller's check; `missing` is the sentence if the bytes are gone. */
export async function openStored(fileId: string, opts: { preview?: boolean; missing?: string } = {}) {
  const row = await prisma.storedFile.findUnique({ where: { id: fileId } });
  if (!row) throw notFound();
  const name = opts.preview ? row.previewName : row.storedName;
  if (!name) throw notFound();
  try {
    const data = await readFile(fileAt(name));
    return opts.preview
      ? { data, fileName: row.fileName.replace(/\.[^.]+$/, "") + ".jpg", mimeType: "image/jpeg", sizeBytes: data.length }
      : { data, fileName: row.fileName, mimeType: row.mimeType, sizeBytes: row.sizeBytes };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") throw new ConflictError(opts.missing ?? "This file is missing. Upload it again");
    throw e;
  }
}

async function removeBytes(row: { storedName: string; previewName: string | null }) {
  await rm(fileAt(row.storedName), { force: true });
  if (row.previewName) await rm(fileAt(row.previewName), { force: true });
}

/**
 * Lets go of files nobody needs, never one on a post:
 *  - on a post once but on none now (its post was deleted): marked removed now;
 *  - never put on a post, sent over a day ago: deleted;
 *  - removed over 30 days ago: deleted.
 * Each delete repeats the guard, so a file a post took meanwhile stays.
 */
export async function sweepFiles(now = new Date()): Promise<{ deleted: number; released: number }> {
  const { count: released } = await prisma.storedFile.updateMany({
    where: { attachedAt: { not: null }, removedAt: null, ...notLinked },
    data: { removedAt: now },
  });
  const guard: Prisma.StoredFileWhereInput = {
    ...notLinked,
    OR: [
      { attachedAt: null, createdAt: { lt: new Date(now.getTime() - UNATTACHED_KEEP_MS) } },
      { removedAt: { lt: new Date(now.getTime() - REMOVED_KEEP_MS) } },
    ],
  };
  const due = await prisma.storedFile.findMany({ where: guard, select: { id: true, storedName: true, previewName: true }, take: 1000 });
  let deleted = 0;
  for (const f of due) {
    try {
      const { count } = await prisma.storedFile.deleteMany({ where: { id: f.id, ...guard } });
      if (count !== 1) continue;
    } catch (e) {
      // A post took it between the check and the delete: the database refuses, and it stays.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2003") continue;
      throw e;
    }
    await removeBytes(f);
    deleted++;
  }
  return { deleted, released };
}

/** Runs the sweep now and every hour. */
export function startFileSweeps(everyMs = HOUR): () => void {
  const run = () => {
    sweepFiles()
      .then((r) => { if (r.deleted || r.released) log.info("files.sweep", `Stored files: ${r.deleted} let go, ${r.released} no longer on a post`, r); })
      .catch((e) => log.error("files.sweep_failed", "Letting go of old files failed", e));
  };
  run();
  const timer = setInterval(run, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
