import { fileKey, kindOf, postKey } from "@core";
import { apiRequest, ApiError, BackendUnreachableError, getToken } from "../data/api/apiClient";
import type { FileRef, UploadOut } from "../features/files/types";
import { uploadBlob, type UploadPart } from "../features/files/uploadApi";
import { uploadQuery, type Material } from "../features/teacherApp/material";
import { keepsCopy } from "./platform";
import { newItemId } from "./queue";
import { isAway, markAway } from "./reach";
import { db } from "./store";
import { openKey, seal, sealBytes, unseal, unsealBytes, vaultOwner, type Sealed } from "./vault";

/**
 * A teacher's uploads and posts that got no answer wait here, sealed, and go up by themselves when the college
 * answers again (spec 2026-11-22 §4.5; whole posts with several files: spec 2026-11-25). Each keeps one
 * Idempotency-Key, so a resend never makes two: a post's files go with `<key>_f<i>` and the post itself with
 * `<key>_post`. They need the owner's session to be sent, so unlike waiting marks they go with the person
 * (`clearPerson`). Store "outbox": key -> { meta: sealed OutboxItem, body: sealed bytes }.
 */

/** One file sent alone: the way before posts took several files. Items kept that way still go up. */
export type ShareDraft = { file: File; title: string; note: string; classIds: string[] };

/** A whole post: its texts (`body`, without `files`) and every file with its caption and small picture copy. */
export type PostDraft = {
  area: "material" | "homework";
  body: Record<string, unknown>;
  files: { blob: Blob; name: string; caption: string; preview: Blob | null }[];
  /** Plain words for the row while it waits (class and subject). */
  label?: string;
};
type PostMeta = {
  area: PostDraft["area"]; body: Record<string, unknown>; label: string;
  files: { name: string; mimeType: string; sizeBytes: number; caption: string; previewSize: number }[];
};

export type OutboxItem = {
  key: string; fileName: string; mimeType: string; sizeBytes: number;
  title: string; note: string; classIds: string[]; madeAt: string;
  /** Set for a whole post; the file fields above then describe its first file. */
  post?: PostMeta;
  /** Set when the college refused it: its own words. */
  answer?: { status: number; message: string };
};
type Rec = { meta: Sealed; body: Sealed };

export const OUTBOX_PREFIX = "outbox:";
export const isWaitingUpload = (m: { id: string }) => m.id.startsWith(OUTBOX_PREFIX);

/** The normal upload route, with the item's key so a repeat is done once. */
export function uploadWithKey(d: ShareDraft, key: string): Promise<Material> {
  return apiRequest<Material>(`/api/materials/mine?${uploadQuery({ fileName: d.file.name, title: d.title, note: d.note, classIds: d.classIds })}`, {
    method: "POST", body: d.file,
    headers: { "Content-Type": d.file.type || "application/octet-stream", "Idempotency-Key": key },
  });
}

/** What a post needs from the college: one file up, and the post itself. Apart so a test can stand in for it. */
export type PostIo = {
  upload: (part: UploadPart, key: string) => Promise<UploadOut>;
  create: (area: PostDraft["area"], body: Record<string, unknown>, key: string) => Promise<unknown>;
};
const liveIo: PostIo = {
  upload: uploadBlob,
  create: (area, body, key) =>
    apiRequest<unknown>(area === "material" ? "/api/materials/mine" : "/api/class-board/homework", {
      method: "POST", body: JSON.stringify(body), headers: { "Idempotency-Key": key },
    }),
};

/**
 * Send a whole post: each file (and its small copy) under `<key>_f<i>`, then the post naming them under
 * `<key>_post`. The same key on a second try gives the same answers, so nothing is made twice.
 */
export async function sendPost(d: PostDraft, key: string, io: PostIo = liveIo): Promise<void> {
  const refs: FileRef[] = [];
  for (const [i, f] of d.files.entries()) {
    const up = await io.upload({ body: f.blob, name: f.name, preview: f.preview }, fileKey(key, i));
    refs.push({ uploadId: up.id, caption: f.caption });
  }
  await io.create(d.area, { ...d.body, files: refs }, postKey(key));
}

const noAnswer = (e: unknown) =>
  e instanceof BackendUnreachableError || (e instanceof ApiError && [502, 503, 504].includes(e.status));

async function canKeep(): Promise<boolean> {
  if (!keepsCopy() || !(await openKey())) return false;
  return (await vaultOwner())?.kind === "teacher";
}

const textOf = (v: unknown) => (typeof v === "string" ? v : "");

export function asMaterial(i: OutboxItem): Material {
  const files = i.post
    ? i.post.files.map((f, n) => ({ id: `file-${n}`, name: f.name, kind: kindOf(f.name) ?? "", mimeType: f.mimeType, sizeBytes: f.sizeBytes, caption: f.caption, hasPreview: false }))
    : [{ id: "file", name: i.fileName, kind: kindOf(i.fileName) ?? "", mimeType: i.mimeType, sizeBytes: i.sizeBytes, caption: "", hasPreview: false }];
  return {
    id: OUTBOX_PREFIX + i.key, title: i.title.trim() || i.fileName, note: i.note.trim(), files,
    classIds: i.classIds, createdAt: i.madeAt, updatedAt: i.madeAt,
  };
}

async function keep(d: ShareDraft, key: string, now: Date): Promise<OutboxItem> {
  const item: OutboxItem = {
    key, fileName: d.file.name, mimeType: d.file.type || "application/octet-stream", sizeBytes: d.file.size,
    title: d.title, note: d.note, classIds: d.classIds, madeAt: now.toISOString(),
  };
  const rec: Rec = { meta: await seal(item), body: await sealBytes(await d.file.arrayBuffer()) };
  await (await db()).put("outbox", rec, key);
  return item;
}

/** A post's bytes in one piece: every file in order, then every small copy that exists in order. */
async function keepPost(d: PostDraft, key: string, now: Date): Promise<OutboxItem> {
  const meta: PostMeta = {
    area: d.area, body: d.body, label: d.label ?? "",
    files: d.files.map((f) => ({
      name: f.name, mimeType: f.blob.type || "application/octet-stream", sizeBytes: f.blob.size, caption: f.caption, previewSize: f.preview?.size ?? 0,
    })),
  };
  const first = meta.files[0];
  const classes = d.body.classIds;
  const item: OutboxItem = {
    key, fileName: first?.name ?? "", mimeType: first?.mimeType ?? "", sizeBytes: meta.files.reduce((n, f) => n + f.sizeBytes, 0),
    title: textOf(d.body.title), note: textOf(d.body.note) || textOf(d.body.details),
    classIds: Array.isArray(classes) ? classes.map(String) : d.body.classId ? [String(d.body.classId)] : [],
    madeAt: now.toISOString(), post: meta,
  };
  const pieces: Blob[] = [...d.files.map((f) => f.blob), ...d.files.flatMap((f) => (f.preview ? [f.preview] : []))];
  const rec: Rec = { meta: await seal(item), body: await sealBytes(await new Blob(pieces).arrayBuffer()) };
  await (await db()).put("outbox", rec, key);
  return item;
}

/** The files of a kept post, cut back out of its bytes. */
function unpackPost(p: PostMeta, bytes: ArrayBuffer): PostDraft["files"] {
  const all = new Blob([bytes]);
  let at = 0;
  const blobs = p.files.map((f) => { const b = all.slice(at, at + f.sizeBytes, f.mimeType); at += f.sizeBytes; return b; });
  return p.files.map((f, i) => {
    let preview: Blob | null = null;
    if (f.previewSize > 0) { preview = all.slice(at, at + f.previewSize, "image/jpeg"); at += f.previewSize; }
    return { blob: blobs[i], name: f.name, caption: f.caption, preview };
  });
}

/**
 * Share a file; when the college gives no answer (or is known to be away) and the phone app keeps the
 * teacher's copy, keep it to send later and show it as shared. Any refusal is shown as online.
 */
export async function shareOrKeep(d: ShareDraft, send: (d: ShareDraft, key: string) => Promise<Material> = uploadWithKey, now: Date = new Date()): Promise<Material> {
  const key = newItemId();
  if (isAway() && (await canKeep())) return asMaterial(await keep(d, key, now));
  try {
    return await send(d, key);
  } catch (e) {
    if (!noAnswer(e) || !(await canKeep())) throw e;
    markAway();
    return asMaterial(await keep(d, key, now));
  }
}

/**
 * Send a whole post (homework or material) with its files. With no answer from the college, or when it is
 * known to be away, the phone app keeps it sealed to send later ("kept"). A browser keeps nothing: the
 * error comes back and the teacher's form stays filled. Any refusal comes back as an error too.
 * `key` is the form's own key for this try when it has one, so a second try is the same post.
 */
export async function postOrKeep(
  d: PostDraft, send: (d: PostDraft, key: string) => Promise<void> = sendPost, key: string = newItemId(), now: Date = new Date(),
): Promise<"sent" | "kept"> {
  if (isAway() && (await canKeep())) { await keepPost(d, key, now); return "kept"; }
  try {
    await send(d, key);
    return "sent";
  } catch (e) {
    if (!noAnswer(e) || !(await canKeep())) throw e;
    markAway();
    await keepPost(d, key, now);
    return "kept";
  }
}

/** Every item still here, oldest first (empty while locked). */
export async function outboxItems(): Promise<OutboxItem[]> {
  if (!(await openKey())) return [];
  const store = await db();
  const out: OutboxItem[] = [];
  for (const k of (await store.getAllKeys("outbox")) as string[]) {
    const rec = (await store.get("outbox", k)) as Rec | undefined;
    if (!rec) continue;
    try { out.push((await unseal(rec.meta)) as OutboxItem); } catch { /* another person's leftovers cannot be read */ }
  }
  return out.sort((a, b) => a.madeAt.localeCompare(b.madeAt));
}

/** The kept file of a waiting upload or post (to view or download it before it goes up). */
export async function outboxFile(id: string, fileId?: string): Promise<Blob> {
  const key = id.startsWith(OUTBOX_PREFIX) ? id.slice(OUTBOX_PREFIX.length) : id;
  const rec = (await (await db()).get("outbox", key)) as Rec | undefined;
  if (!rec || !(await openKey())) throw new ApiError("This file is not here any more.", 404, "not_found", null);
  const meta = (await unseal(rec.meta)) as OutboxItem;
  const bytes = await unsealBytes(rec.body);
  if (!meta.post) return new Blob([bytes], { type: meta.mimeType });
  const at = Number(/^file-(\d+)$/.exec(fileId ?? "")?.[1] ?? 0);
  const one = unpackPost(meta.post, bytes)[at];
  if (!one) throw new ApiError("This file is not here any more.", 404, "not_found", null);
  return one.blob;
}

/** The teacher decided not to share a waiting upload after all. */
export async function dropOutbox(id: string): Promise<void> {
  await (await db()).delete("outbox", id.startsWith(OUTBOX_PREFIX) ? id.slice(OUTBOX_PREFIX.length) : id);
}

/** The college said the due day had passed by the time a homework post arrived. */
const isDueRefusal = (a: { status: number; message: string }) => a.status === 422 && /\bdue (date|day)\b/i.test(a.message);
/** A kept homework post that only needs a new due day (its files wait on the phone until then). */
export const needsDate = (i: OutboxItem): boolean => !!(i.post?.area === "homework" && i.answer && isDueRefusal(i.answer));

/** The server's list with the waiting uploads first, as if shared (refused ones are left to the Settings line). */
export async function mergeOutbox(list: Material[]): Promise<Material[]> {
  if (!keepsCopy()) return list;
  const waiting = (await outboxItems()).filter((i) => !i.answer && (!i.post || i.post.area === "material")).map(asMaterial).reverse();
  return waiting.length ? [...waiting, ...list] : list;
}

/** Kept posts of one kind for its own list: waiting ones, and homework that needs a new due day. Oldest first. */
export async function waitingPosts(area: PostDraft["area"]): Promise<OutboxItem[]> {
  if (!keepsCopy()) return [];
  return (await outboxItems()).filter((i) => i.post?.area === area && (!i.answer || needsDate(i)));
}

/**
 * Change date: the kept post as a draft for the form. The kept copy stays (`dropOutbox`) until the form's new post
 * has gone or been kept, so closing the form never loses the files. Null when it is not here.
 */
export async function outboxDraft(key: string): Promise<PostDraft | null> {
  if (!(await openKey())) return null;
  const store = await db();
  const rec = (await store.get("outbox", key)) as Rec | undefined;
  if (!rec) return null;
  let meta: OutboxItem;
  let bytes: ArrayBuffer;
  try { meta = (await unseal(rec.meta)) as OutboxItem; bytes = await unsealBytes(rec.body); } catch { return null; }
  if (!meta.post) return null;
  return { area: meta.post.area, body: meta.post.body, files: unpackPost(meta.post, bytes), label: meta.post.label };
}

export async function outboxCounts(): Promise<{ toSend: number; refused: OutboxItem[] }> {
  const all = await outboxItems();
  return { toSend: all.filter((i) => !i.answer).length, refused: all.filter((i) => i.answer && !needsDate(i)) };
}

/** Clears what the college refused, except homework waiting for a new due day (the teacher decides that on the list). */
export async function clearRefusedUploads(): Promise<void> {
  for (const i of (await outboxItems()).filter((x) => x.answer && !needsDate(x))) await dropOutbox(i.key);
}

/** Plain words for an upload or post the college did not take. */
export function refusedUploadLine(i: OutboxItem): string {
  const name = i.title.trim() || i.fileName;
  if (i.post) return i.answer?.message ? `${name} was not sent: ${i.answer.message}` : `${name} was not sent.`;
  return i.answer?.message ? `${name} was not shared: ${i.answer.message}` : `${name} was not shared.`;
}

/** The line on a kept post's own row once the college has refused it. */
export function refusedPostLine(i: OutboxItem): string {
  if (!i.answer) return "";
  if (needsDate(i)) return "Not sent: due date passed";
  return i.answer.message ? `Not sent: ${i.answer.message}` : "Not sent";
}

let running: Promise<number> | null = null;

/**
 * Send waiting uploads and posts one at a time, oldest first. Taken: gone from here. Refused: kept with the
 * college's words. Session ended, too many tries or no answer: stop, try again later. Returns how many went.
 */
export function sendOutbox(
  send: (d: ShareDraft, key: string) => Promise<Material> = uploadWithKey,
  sendNew: (d: PostDraft, key: string) => Promise<void> = sendPost,
): Promise<number> {
  if (!keepsCopy() || !getToken()) return Promise.resolve(0);
  running ??= run(send, sendNew).finally(() => { running = null; });
  return running;
}

async function run(send: (d: ShareDraft, key: string) => Promise<Material>, sendNew: (d: PostDraft, key: string) => Promise<void>): Promise<number> {
  if ((await vaultOwner())?.kind !== "teacher") return 0;
  let sent = 0;
  for (const item of await outboxItems()) {
    if (item.answer) continue;
    const store = await db();
    const rec = (await store.get("outbox", item.key)) as Rec | undefined;
    if (!rec) continue;
    let bytes: ArrayBuffer;
    try {
      bytes = await unsealBytes(rec.body);
    } catch {
      return sent; // locked meanwhile
    }
    try {
      if (item.post) await sendNew({ area: item.post.area, body: item.post.body, files: unpackPost(item.post, bytes), label: item.post.label }, item.key);
      else await send({ file: new File([bytes], item.fileName, { type: item.mimeType }), title: item.title, note: item.note, classIds: item.classIds }, item.key);
      await store.delete("outbox", item.key);
      sent++;
    } catch (e) {
      if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 401 && e.status !== 429) {
        await store.put("outbox", { ...rec, meta: await seal({ ...item, answer: { status: e.status, message: e.message } }) }, item.key);
        continue;
      }
      // Session ended (401), too many tries (429), no answer or anything else: stop, keep it, try later.
      if (noAnswer(e)) markAway();
      return sent;
    }
  }
  return sent;
}
