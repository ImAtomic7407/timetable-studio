import { Router } from "express";
import { z } from "zod";
import { body, h } from "../util.js";
import { deviceHashOf, DEVICE_HEADER } from "../../services/birthCheck.js";
import { itemShape, MAX_ITEMS_PER_SEND, takeItems } from "../../services/queueSend.js";

/**
 * Marks a phone kept while it could not reach the server, sent with no sign-in: each item
 * proves itself with the signature the phone made when the person did it
 * (services/queueSend.ts). Mounted before `authenticate`, so everything here is limited:
 * by address and by phone, and tighter for items that were not accepted.
 */
export const queueRouter = Router();

const WINDOW_MS = 60_000;
const MAX_SENDS_PER_ADDRESS = 120;
const MAX_SENDS_PER_DEVICE = 30;
const MAX_REFUSED_PER_ADDRESS = 20;

const sends = new Map<string, number[]>();
const refused = new Map<string, number[]>();

/** For tests. */
export function resetQueueLimits() {
  sends.clear();
  refused.clear();
}

function count(map: Map<string, number[]>, key: string, now: number): number {
  const recent = (map.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  map.set(key, recent);
  if (map.size > 10_000) for (const [k, v] of map) if (!v.some((t) => now - t < WINDOW_MS)) map.delete(k);
  return recent.length;
}
const note = (map: Map<string, number[]>, key: string, now: number, times = 1) => {
  const recent = map.get(key) ?? [];
  for (let i = 0; i < times; i++) recent.push(now);
  map.set(key, recent);
};

const sendBody = z.object({ items: z.array(itemShape).min(1).max(MAX_ITEMS_PER_SEND) });

queueRouter.post("/send", h(async (req, res) => {
  res.set("Cache-Control", "no-store");
  const now = Date.now();
  const address = req.ip ?? req.socket.remoteAddress ?? "unknown";
  const device = deviceHashOf(req.get(DEVICE_HEADER)) ?? "none";
  if (count(sends, `a:${address}`, now) >= MAX_SENDS_PER_ADDRESS || count(sends, `d:${device}`, now) >= MAX_SENDS_PER_DEVICE ||
      count(refused, address, now) >= MAX_REFUSED_PER_ADDRESS) {
    res.status(429).json({ error: { code: "rate_limited", message: "Too many tries. Wait a minute." } });
    return;
  }
  note(sends, `a:${address}`, now);
  note(sends, `d:${device}`, now);

  const { items } = body(sendBody, req);
  const results = await takeItems(items, req.get("x-sent-at") ?? undefined);
  const bad = results.filter((r) => r.outcome === "not_accepted").length;
  if (bad) note(refused, address, now, bad);
  res.json({ results });
}));
