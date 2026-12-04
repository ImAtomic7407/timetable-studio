import type { NextFunction, Request, Response } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../../db/client.js";
import { ServiceError } from "../../services/errors.js";
import { requireAuth } from "./auth.js";
import { WRITE_KEY } from "@core";

/**
 * A write sent with an `Idempotency-Key` is done once. The first answer is kept
 * for 7 days, per person; sending the same key again (the phone never saw the
 * reply) gets that answer back and writes nothing twice. Another person using
 * the same key neither sees nor takes it. Only successes are kept: a refusal or a
 * server error wrote nothing, so a resend simply runs again.
 */
export const KEEP_DAYS = 7;
const KEY = WRITE_KEY; // shared with the app, which makes file and post keys with @core fileKey/postKey
const MAX_KEPT_BYTES = 200_000;
const WRITES = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Same key arriving twice at once: the second waits for the first, then gets its answer. */
const inFlight = new Map<string, Promise<void>>();

export async function idempotent(req: Request, res: Response, next: NextFunction) {
  const key = req.get("idempotency-key");
  if (!key || !WRITES.has(req.method)) return next();
  if (!KEY.test(key)) return next(new ServiceError("The key for this write is not valid", 422, "bad_idempotency_key"));
  try {
    const userId = requireAuth(req).user.id;
    const slot = `${userId}\u0000${key}`;
    const earlier = inFlight.get(slot);
    if (earlier) await earlier;

    const kept = await prisma.idempotentReply.findUnique({ where: { userId_key: { userId, key } } });
    if (kept) {
      res.set("Idempotent-Replay", "true");
      res.status(kept.status).json(kept.body);
      return;
    }

    let release!: () => void;
    inFlight.set(slot, new Promise<void>((r) => { release = r; }));
    const done = () => {
      if (inFlight.delete(slot)) release();
    };
    res.once("close", done);

    const send = res.json.bind(res);
    res.json = (body?: unknown) => {
      const status = res.statusCode;
      const text = JSON.stringify(body ?? {});
      // Only a success is kept. A refusal (4xx) wrote nothing, and its cause may be fixed before the
      // next try (the office adds the class, the teacher is marked in), so the same key must run again.
      if (status >= 400 || text.length > MAX_KEPT_BYTES) return send(body);
      // Keep the answer before it goes out, so a resend straight after finds it.
      prisma.idempotentReply
        .create({ data: { userId, key, status, body: JSON.parse(text) as Prisma.InputJsonValue } })
        .catch(() => {})
        .finally(() => send(body));
      return res;
    };
    next();
  } catch (e) {
    next(e);
  }
}

/** Forget answers kept longer than 7 days. Returns how many. Run at start-up and daily. */
export async function purgeIdempotent(now = new Date()): Promise<number> {
  const { count } = await prisma.idempotentReply.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - KEEP_DAYS * 86_400_000) } } });
  return count;
}

/** Start-up clean-up and then once a day. The timer never keeps the process alive. */
export function startIdempotentCleanup(): void {
  const run = () => { purgeIdempotent().catch(() => {}); };
  run();
  setInterval(run, 24 * 3_600_000).unref();
}
