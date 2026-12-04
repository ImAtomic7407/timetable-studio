import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { ITEM_ID, ITEM_KINDS, signedText, type QueueItem } from "@core";
import { prisma } from "../db/client.js";
import { deriveMarkKey, hasKey } from "../auth/qrKeys.js";
import { deviceHashOf } from "./birthCheck.js";
import { ServiceError } from "./errors.js";
import { openSheet, scan, setMark } from "./classAttendance.js";

/**
 * Marks a teacher made on a phone that could not reach the server, sent later with NO
 * sign-in (docs/superpowers/specs/2026-11-20-offline-app-design.md, section 8).
 *
 * What stands in for the session is the item's signature: the phone signed it when it
 * was made, with the mark key it got at its last online sign-in (`rememberDevice`). The
 * server works the same key out again from the card key ring, so a made-up, changed or
 * borrowed item (another person's, another phone's) does not check out. After that the
 * server believes nothing the phone says about itself: the phone must still be allowed
 * (`revokedAt`), the account active, the class still that teacher's or their cover, the
 * time inside the window (judged on the corrected time it was made) and a student's card
 * still good. Every item that arrives is kept for good, with the answer it got.
 */

/** A phone's clock may be this far ahead of the server's before the item is refused. */
export const FUTURE_SLACK_MS = 60_000;
/** Older than this, a mark is no longer taken even if the class window were open. */
export const MAX_AGE_MS = 14 * 24 * 3_600_000;
export const MAX_ITEMS_PER_SEND = 20;

export const itemShape = z.object({
  itemId: z.string().regex(ITEM_ID),
  kind: z.enum(ITEM_KINDS),
  userId: z.string().min(1).max(100),
  deviceId: z.string().min(1).max(100),
  madeAt: z.string().max(40),
  payload: z.string().max(2_000),
  sig: z.string().max(100),
});

const classRef = { date: z.string().max(10), period: z.number().int().min(1).max(20), classId: z.string().min(1).max(100) };
const scanPayload = z.object({ ...classRef, code: z.string().max(200) });
const markPayload = z.object({ ...classRef, studentId: z.string().min(1).max(100), present: z.boolean() });

/** What the phone is told about one item: nothing about any student. */
export type ItemResult = {
  itemId: string;
  /** 200 done (or done before), 4xx refused for good, 401 not accepted at all (not kept). */
  status: number;
  outcome: "applied" | "already" | "refused" | "not_accepted";
  code?: string;
  message?: string;
  /** True when this item had been sent before and this is the first answer again. */
  repeated?: boolean;
};

const refusedAll: Omit<ItemResult, "itemId"> = { status: 401, outcome: "not_accepted", code: "not_accepted", message: "This was not accepted" };

/** True when `sig` is the item signed with `key`. Compared in constant time. */
export function signatureIsGood(item: QueueItem, key: string): boolean {
  const want = createHmac("sha256", key).update(signedText(item)).digest();
  let got: Buffer;
  try {
    got = Buffer.from(item.sig, "base64url");
  } catch {
    return false;
  }
  return got.length === want.length && timingSafeEqual(got, want);
}

/** The time the person did it, with the phone's clock error taken out; or a reason it cannot be believed. */
export function correctedMadeAt(madeAt: string, sentAt: string | undefined, now: Date): { at: Date } | { refuse: string; code: string } {
  const made = Date.parse(madeAt);
  const sent = sentAt ? Date.parse(sentAt) : NaN;
  if (!Number.isFinite(made) || !Number.isFinite(sent)) return { refuse: "The time this was made could not be read", code: "bad_made_at" };
  const corrected = made + (now.getTime() - sent);
  if (corrected > now.getTime() + FUTURE_SLACK_MS) return { refuse: "This was dated in the future, so it was not applied", code: "made_in_future" };
  if (corrected < now.getTime() - MAX_AGE_MS) return { refuse: "This is too old to be applied", code: "too_old" };
  return { at: new Date(corrected) };
}

async function keep(item: QueueItem, deviceHash: string, at: Date, now: Date, r: ItemResult, applied: boolean): Promise<void> {
  const { itemId: _id, repeated: _r, ...rest } = r;
  await prisma.queuedItem.create({
    data: { userId: item.userId, itemId: item.itemId, deviceHash, kind: item.kind, payload: item.payload, madeAt: at, receivedAt: now, applied, status: r.status, body: rest },
  });
}

async function run(item: QueueItem, at: Date, now: Date): Promise<{ result: Omit<ItemResult, "itemId">; applied: boolean }> {
  try {
    if (item.kind === "attendance.scan") {
      const p = scanPayload.parse(JSON.parse(item.payload));
      const sheet = await openSheet(item.userId, { date: p.date, period: p.period, classId: p.classId }, now, at);
      const out = await scan(item.userId, sheet.id, p.code, now, at);
      if (out.result === "marked") return { result: { status: 200, outcome: "applied" }, applied: true };
      if (out.result === "already") return { result: { status: 200, outcome: "already" }, applied: true };
      return { result: { status: 200, outcome: "refused", code: out.result, message: "This card was not accepted" }, applied: false };
    }
    const p = markPayload.parse(JSON.parse(item.payload));
    const sheet = await openSheet(item.userId, { date: p.date, period: p.period, classId: p.classId }, now, at);
    await setMark(item.userId, sheet.id, p.studentId, p.present, now, at);
    return { result: { status: 200, outcome: "applied" }, applied: true };
  } catch (e) {
    if (e instanceof ServiceError) return { result: { status: e.status, outcome: "refused", code: e.code, message: e.message }, applied: false };
    if (e instanceof z.ZodError || e instanceof SyntaxError) {
      return { result: { status: 422, outcome: "refused", code: "validation_failed", message: "This could not be read" }, applied: false };
    }
    throw e;
  }
}

/**
 * Take one item. `sentAt` is the phone's clock as it sends (the same for every item in a send).
 * A 429 answer from the scan limiter is not kept, so the item can be sent again.
 */
export async function takeItem(raw: QueueItem, sentAt: string | undefined, now = new Date()): Promise<ItemResult> {
  const item = raw;
  const deviceHash = deviceHashOf(item.deviceId);
  if (!deviceHash) return { itemId: item.itemId, ...refusedAll };
  const device = await prisma.knownDevice.findUnique({ where: { userId_deviceHash: { userId: item.userId, deviceHash } } });
  if (!device || device.revokedAt || device.markKeyVersion === null || !hasKey(device.markKeyVersion)) return { itemId: item.itemId, ...refusedAll };
  const key = deriveMarkKey(device.markKeyVersion, item.userId, deviceHash, device.markRev);
  if (!signatureIsGood(item, key)) return { itemId: item.itemId, ...refusedAll };

  // From here the item is the person's own. Done before? Give the first answer back.
  const before = await prisma.queuedItem.findUnique({ where: { userId_itemId: { userId: item.userId, itemId: item.itemId } } });
  if (before) return { itemId: item.itemId, ...(before.body as Omit<ItemResult, "itemId">), status: before.status, repeated: true };

  const user = await prisma.user.findUnique({ where: { id: item.userId }, select: { isActive: true, mustChangePassword: true } });
  if (!user?.isActive || user.mustChangePassword) return { itemId: item.itemId, ...refusedAll };

  const time = correctedMadeAt(item.madeAt, sentAt, now);
  const stamp = "at" in time ? time.at : new Date(Number.isFinite(Date.parse(item.madeAt)) ? Date.parse(item.madeAt) : now.getTime());
  let result: Omit<ItemResult, "itemId">;
  let applied = false;
  if ("refuse" in time) result = { status: 422, outcome: "refused", code: time.code, message: time.refuse };
  else ({ result, applied } = await run(item, time.at, now));

  if (result.status === 429) return { itemId: item.itemId, ...result }; // slowed down: try again later, nothing kept
  try {
    await keep(item, deviceHash, stamp, now, { itemId: item.itemId, ...result }, applied);
  } catch (e) {
    // Two sends of the same item at once: the other one won; give its answer.
    const won = await prisma.queuedItem.findUnique({ where: { userId_itemId: { userId: item.userId, itemId: item.itemId } } });
    if (!won) throw e;
    return { itemId: item.itemId, ...(won.body as Omit<ItemResult, "itemId">), status: won.status, repeated: true };
  }
  return { itemId: item.itemId, ...result };
}

/** Take a send of items, oldest first as the phone listed them. */
export async function takeItems(items: QueueItem[], sentAt: string | undefined, now = new Date()): Promise<ItemResult[]> {
  const out: ItemResult[] = [];
  for (const item of items) out.push(await takeItem(item, sentAt, now));
  return out;
}
