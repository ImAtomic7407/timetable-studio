import { Router, Request, Response, NextFunction } from "express";
import * as authService from "../../services/auth.js";
import * as qrService from "../../services/qr.js";
import { z } from "zod";
import { loginBody, qrLoginBody } from "../../validation/schemas.js";
import { body, h } from "../util.js";
import { authenticate, requireAuth, requirePermission } from "../middleware/auth.js";
import { traced } from "../../log/trace.js";

// The password, the session token and the raw card code never reach the log.
const auth = traced("auth", authService, { secretArgs: { login: [1], logout: [0], resolveSession: [0], changeOwnPassword: [1, 2] } });
const qr = traced("qr", qrService, {
  secretArgs: { qrLogin: [0], normaliseCardCode: [0] },
  secretResults: ["normaliseCardCode"],
});

const passwordBody = z.object({ current: z.string().min(1).max(200), next: z.string().max(200) });

/**
 * Auth endpoints. `login` and `qr-login` are the two public routes in the whole API;
 * everything else here needs a valid session. The token is returned in the response body
 * for the client to send back as `Authorization: Bearer <token>` — no cookie,
 * so there is no CSRF surface to defend.
 */
export const authRouter = Router();

/**
 * Per-process sliding window on FAILED card sign-ins. Deliberately simple.
 *
 * Only refusals count. Counting every attempt locked out a queue of staff at a
 * shared front-desk computer — or a whole campus behind one address — after ten
 * good scans in a minute, which looked like the cards failing at random.
 */
const qrFailuresMap = new Map<string, number[]>();
const QR_WINDOW_MS = 60 * 1000;
const QR_MAX_FAILURES = 10;

/** For tests: forget every address's failures. */
export function resetQrAttempts() {
  qrFailuresMap.clear();
}

function qrRateLimit(req: Request, res: Response, next: NextFunction) {
  const ip = req.ip ?? req.socket.remoteAddress ?? "unknown";
  const now = Date.now();

  const failures = (qrFailuresMap.get(ip) ?? []).filter((t) => now - t < QR_WINDOW_MS);
  qrFailuresMap.set(ip, failures);
  if (failures.length >= QR_MAX_FAILURES) {
    res.status(429).json({
      error: {
        code: "rate_limited",
        message: "Too many cards were refused here in the last minute. Wait a minute, or sign in with your username and password.",
      },
    });
    return;
  }
  res.on("finish", () => {
    if (res.statusCode !== 401) return;
    // Read the map again: requests overlap, and each one replaced the array.
    const current = qrFailuresMap.get(ip) ?? [];
    current.push(Date.now());
    qrFailuresMap.set(ip, current);
  });
  next();
}

authRouter.post("/login", h(async (req, res) => {
  const { username, password } = body(loginBody, req);
  res.json(await auth.login(username, password));
}));

authRouter.post("/qr-login", qrRateLimit, h(async (req, res) => {
  const { code } = body(qrLoginBody, req);
  res.json(await qr.qrLogin(code));
}));

// Everything below requires authentication.
authRouter.use(authenticate);


authRouter.post("/logout", h(async (req, res) => {
  const ctx = requireAuth(req);
  const header = req.headers.authorization ?? "";
  const token = header.split(" ")[1] ?? "";
  await auth.logout(token, ctx.session.actorUserId ?? ctx.user.id);
  res.status(204).end();
}));

/** Who am I: the effective user, their permissions, and (if impersonating) the
 * real actor behind the session — all the client needs to render itself. */
authRouter.get("/me", h(async (req, res) => {
  const ctx = requireAuth(req);
  res.json({
    user: ctx.user,
    permissions: [...ctx.permissions],
    impersonating: Boolean(ctx.session.actorUserId),
    actorUserId: ctx.session.actorUserId,
  });
}));

/**
 * Your own sign-in card. Everyone with an account can see whether they have one
 * and replace it themselves — a card is personal, and needing an admin to reprint
 * a lost one is how people end up sharing cards. Issuing revokes the old one.
 */
authRouter.get("/me/qr", h(async (req, res) => {
  res.json(await qr.getQrStatus(requireAuth(req).user.id));
}));

authRouter.post("/me/qr", h(async (req, res) => {
  const ctx = requireAuth(req);
  res.json(await qr.issueQr(ctx.user.id, ctx.session.actorUserId ?? ctx.user.id));
}));

/** Change your own password (the current one is needed). */
authRouter.post("/me/password", h(async (req, res) => {
  const { current, next } = body(passwordBody, req);
  await auth.changeOwnPassword(requireAuth(req), current, next);
  res.status(204).end();
}));

authRouter.post("/impersonate/:userId", requirePermission("impersonate"), h(async (req, res) => {
  const ctx = requireAuth(req);
  // The real actor is always the original account, even if already impersonating.
  const actorId = ctx.session.actorUserId ?? ctx.user.id;
  res.json(await auth.impersonate(actorId, String(req.params.userId)));
}));

authRouter.post("/stop-impersonation", h(async (req, res) => {
  await auth.stopImpersonation(requireAuth(req));
  res.status(204).end();
}));
