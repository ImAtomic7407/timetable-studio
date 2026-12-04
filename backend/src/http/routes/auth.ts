import { Router, Request, Response, NextFunction } from "express";
import * as authService from "../../services/auth.js";
import * as qrService from "../../services/qr.js";
import * as cardLoginService from "../../services/cardLogin.js";
import { ForbiddenError } from "../../services/errors.js";
import { z } from "zod";
import * as faceLoginService from "../../services/faceLogin.js";
import { confirmBirthBody, faceLoginBody, faceRegisterBody, loginBody, qrLoginBody } from "../../validation/schemas.js";
import { DEVICE_HEADER, deviceHashOf, peekChallenge } from "../../services/birthCheck.js";
import { body, h } from "../util.js";
import { authenticate, requireAuth, requirePermission } from "../middleware/auth.js";
import { traced } from "../../log/trace.js";
import { describeWait, passwordBackoff } from "../../auth/passwordBackoff.js";
import { mayEditWords } from "../../services/uiText.js";

// The password, the session token and the raw card code never reach the log.
const auth = traced("auth", authService, { secretArgs: { login: [1, 2], logout: [0], resolveSession: [0], changeOwnPassword: [1, 2] }, secretResults: ["login"] });
const qr = traced("qr", qrService, {
  secretArgs: { qrLogin: [0], normaliseCardCode: [0] },
  secretResults: ["normaliseCardCode", "issueQr", "viewQr"],
});
// Staff cards and student codes both sign in here; the code and the new session token stay out of the log.
const card = traced("cardLogin", cardLoginService, { secretArgs: { cardLogin: [0, 1], confirmBirth: [0, 1, 2] }, secretResults: ["cardLogin", "confirmBirth"] });

// Templates, signatures, device keys, nonces and the password never reach the log.
const face = traced("faceLogin", faceLoginService, {
  secretArgs: { faceLogin: [0], registerFace: [1] },
  secretResults: ["issueChallenge"],
});

const themeBody = z.object({ theme: z.enum(authService.THEMES) });
const passwordBody =z.object({ current: z.string().min(1).max(200), next: z.string().max(200) });

/**
 * Auth endpoints. `login` and `qr-login` are the two public routes in the whole API;
 * everything else here needs a valid session. The token is returned in the response body
 * for the client to send back as `Authorization: Bearer <token>` — no cookie,
 * so there is no CSRF surface to defend.
 */
export const authRouter = Router();
// Sign-in replies hold a session token and the phone's queue key: never kept by a browser or a proxy.
authRouter.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

/**
 * Per-process sliding window on FAILED card sign-ins. Deliberately simple.
 *
 * Only refusals count. Counting every attempt locked out a queue of staff at a
 * shared front-desk computer — or a whole campus behind one address — after ten
 * good scans in a minute, which looked like the cards failing at random.
 */
const WINDOW_MS = 60 * 1000;
const MAX_FAILURES = 10;
/** Past this many keys, the ones with no recent refusal are dropped, so made-up usernames cannot fill the memory. */
const MAX_KEYS = 10_000;

type Limit = { keyOf?: (req: Request) => string; windowMs?: number; max?: number };
const byAddress = (req: Request) => req.ip ?? req.socket.remoteAddress ?? "unknown";

/** A limiter on refused tries (401s only), per address unless told otherwise. One map per limiter. */
function failureLimiter(failuresMap: Map<string, number[]>, message: string, { keyOf = byAddress, windowMs = WINDOW_MS, max = MAX_FAILURES }: Limit = {}) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = keyOf(req);
    const now = Date.now();

    const failures = (failuresMap.get(key) ?? []).filter((t) => now - t < windowMs);
    failuresMap.set(key, failures);
    if (failures.length >= max) {
      res.status(429).json({ error: { code: "rate_limited", message } });
      return;
    }
    res.on("finish", () => {
      if (res.statusCode !== 401) return;
      if (failuresMap.size > MAX_KEYS) {
        for (const [k, times] of failuresMap) if (!times.some((t) => Date.now() - t < windowMs)) failuresMap.delete(k);
      }
      // Read the map again: requests overlap, and each one replaced the array.
      const current = failuresMap.get(key) ?? [];
      current.push(Date.now());
      failuresMap.set(key, current);
    });
    next();
  };
}

const qrFailuresMap = new Map<string, number[]>();
const faceFailuresMap = new Map<string, number[]>();
const loginAddressFailures = new Map<string, number[]>();
const loginNameBackoff = passwordBackoff();

/** For tests: forget every address's failures. */
export function resetQrAttempts() {
  qrFailuresMap.clear();
}
export function resetFaceLoginAttempts() {
  faceFailuresMap.clear();
}
export function resetPasswordAttempts() {
  loginAddressFailures.clear();
  loginNameBackoff.clear();
}

/**
 * Password guessing is held back two ways: one address trying many accounts
 * (10 refusals a minute), and many addresses trying one account (a wait that
 * grows with each wrong password, at most 5 minutes; `auth/passwordBackoff.ts`).
 * The second can keep the real owner waiting for a while; they can still use
 * their card.
 */
const loginByAddress = failureLimiter(
  loginAddressFailures,
  "Too many wrong passwords from here in the last minute. Wait a minute and try again.",
);
/**
 * The wait that grows with wrong tries on one account, shared by password sign-in and the date of birth.
 * `keyOf` names the account (nothing = no limit on this request); `tooMany` is the refusal text.
 */
function nameBackoff(keyOf: (req: Request) => string | undefined, tooMany: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = keyOf(req);
    if (key === undefined) return next();
    const left = loginNameBackoff.waitLeft(key);
    if (left > 0) {
      const seconds = Math.ceil(left / 1000);
      res.setHeader("Retry-After", String(seconds));
      res.status(429).json({ error: { code: "rate_limited", message: tooMany.replace("{wait}", describeWait(left)), retryAfter: seconds } });
      return;
    }
    res.on("finish", () => {
      if (res.statusCode === 401) loginNameBackoff.wrong(key);
      // A password that only opened the date-of-birth question has not finished signing in: it must not
      // wipe the wrong dates counted against the account, or the date could be guessed without limit.
      else if (res.statusCode === 200 && !res.locals.birthPending) loginNameBackoff.right(key);
    });
    next();
  };
}
const loginByName = nameBackoff(
  (req) => String((req.body as { username?: unknown } | undefined)?.username ?? "").trim().toLowerCase(),
  "Too many wrong passwords for this account. Try again in {wait}, or sign in with your card.",
);

const qrRateLimit = failureLimiter(
  qrFailuresMap,
  "Too many cards were refused here in the last minute. Wait a minute, or sign in with your username and password.",
);
const faceRateLimit = failureLimiter(
  faceFailuresMap,
  "Too many faces were refused here in the last minute. Wait a minute, or sign in with your username and password.",
);

const deviceOf = (req: Request) => deviceHashOf(req.get(DEVICE_HEADER));
const asking = (res: Response, out: object) => {
  if ("needsBirthDate" in out) res.locals.birthPending = true;
  res.json(out);
};

authRouter.post("/login", loginByAddress, loginByName, h(async (req, res) => {
  const { username, password, birthCheck } = body(loginBody, req);
  asking(res, await auth.login(username, password, { deviceHash: deviceOf(req), birthCheck }));
}));

authRouter.post("/qr-login", qrRateLimit, h(async (req, res) => {
  const { code, birthCheck } = body(qrLoginBody, req);
  asking(res, await card.cardLogin(code, { deviceHash: deviceOf(req), birthCheck }));
}));

/**
 * A student on a new device gives the date of birth after the password or card.
 * Same limits as /login: refusals count per address and, by username, in the same
 * growing wait as wrong passwords. The date is in the body only; it is never logged.
 */
const confirmByName = nameBackoff(
  (req) => peekChallenge((req.body as { challenge?: unknown } | undefined)?.challenge)?.username.toLowerCase(),
  "Too many wrong tries for this account. Try again in {wait}.",
);
authRouter.post("/confirm-birth", loginByAddress, confirmByName, h(async (req, res) => {
  const { challenge, birthDate } = body(confirmBirthBody, req);
  res.json(await card.confirmBirth(challenge, birthDate, deviceOf(req)));
}));

/** Face sign-in: public, like the card. The decision is made in the service; see docs/design-face-login.md. */
authRouter.get("/face/info", h(async (_req, res) => res.json(await face.getInfo())));
authRouter.post("/face/challenge", faceRateLimit, h(async (_req, res) => res.json(face.issueChallenge())));
authRouter.post("/face-login", faceRateLimit, h(async (req, res) => {
  res.json(await face.faceLogin(body(faceLoginBody, req)));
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
    method: ctx.session.method,
    // The wording studio's bar shows only to someone who may change the words (services/uiText.ts).
    editsWords: await mayEditWords(ctx.permissions, ctx.session.actorUserId),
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

/**
 * Your own card, shown again, so a lost printout is no reason to make a new one.
 * Not while viewing as someone else: the helper has their own way to see a card.
 * `card` is null when it cannot be shown (none yet, or one made before cards could be shown again).
 */
authRouter.get("/me/qr/card", h(async (req, res) => {
  const ctx = requireAuth(req);
  if (ctx.session.actorUserId) throw new ForbiddenError("Stop viewing as someone else to see their card here");
  res.json({ card: await qr.viewQr(ctx.user.id) });
}));

authRouter.post("/me/qr", h(async (req, res) => {
  const ctx = requireAuth(req);
  // A card is a lasting way in: never made for the person being viewed as (that would
  // hand the viewer a working key and quietly stop the owner's own card).
  if (ctx.session.actorUserId) throw new ForbiddenError("Stop viewing as someone else to make a card here");
  res.json(await qr.issueQr(ctx.user.id, ctx.session.actorUserId ?? ctx.user.id));
}));

/** Your own face sign-in: see it, register this computer, forget one, remove it all. */
authRouter.get("/me/face", h(async (req, res) => res.json(await face.getOwnStatus(requireAuth(req)))));
authRouter.put("/me/face", h(async (req, res) => res.json(await face.registerFace(requireAuth(req), body(faceRegisterBody, req)))));
authRouter.delete("/me/face", h(async (req, res) => {
  await face.removeOwnFace(requireAuth(req));
  res.status(204).end();
}));
authRouter.delete("/me/face/devices/:id", h(async (req, res) => {
  await face.removeOwnDevice(requireAuth(req), String(req.params.id));
  res.status(204).end();
}));

/** Light, dark or follow the device, kept on your own account. */
authRouter.put("/me/theme", h(async (req, res) => {
  res.json(await auth.setOwnTheme(requireAuth(req), body(themeBody, req).theme));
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
