import { prisma } from "../db/client.js";
import { randomInt } from "node:crypto";
import { CardRefusedError, NotFoundError } from "./errors.js";
import { recordAudit } from "./audit.js";
import { generateToken, hashToken, sessionExpiry } from "../auth/tokens.js";
import { toSafeUser, permissionSet, type LoginResult } from "./auth.js";

/** The wire format. Version prefix so a future format can coexist. */
export const QR_PREFIX = "CTS1";

/**
 * The short code printed under the QR, for when there is no camera or the code
 * will not scan. No 0/O, 1/I/L — nothing that reads as something else. Twelve
 * characters from 31 is about 59 bits, far past guessing at ten tries a minute.
 */
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const CODE_LENGTH = 12;

function generateCardCode(): string {
  let raw = "";
  for (let i = 0; i < CODE_LENGTH; i++) raw += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return raw.match(/.{4}/g)!.join("-");
}

/** However it was typed — lower case, spaces, dashes — or null if it cannot be a card code. */
export function normaliseCardCode(typed: string): string | null {
  const raw = typed.toUpperCase().replace(/[\s-]/g, "");
  if (raw.length !== CODE_LENGTH) return null;
  for (const ch of raw) if (!CODE_ALPHABET.includes(ch)) return null;
  return raw;
}

const OTHER_WAY = "sign in with your username and password";
const onDay = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

/**
 * Issue (or re-issue) a user's QR credential. Revokes any live one first, so a
 * person has exactly one valid card. Returns the payload ONCE — never again.
 */
export async function issueQr(
  userId: string,
  actorUserId?: string
): Promise<{ credentialId: string; payload: string; cardCode: string; issuedAt: Date }> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    throw new NotFoundError("User", userId);
  }

  // Revoke any existing active QR credential first
  await prisma.qrCredential.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });

  const secret = generateToken();
  const secretHash = hashToken(secret);
  const cardCode = generateCardCode();

  const cred = await prisma.qrCredential.create({
    data: {
      userId,
      secretHash,
      codeHash: hashToken(normaliseCardCode(cardCode)!),
      issuedByUserId: actorUserId ?? null,
    },
  });

  const payload = `${QR_PREFIX}:${cred.id}.${secret}`;

  await recordAudit({
    action: "qr_issue",
    actorUserId,
    targetType: "user",
    targetId: userId,
    detail: { credentialId: cred.id },
  });

  return {
    credentialId: cred.id,
    payload,
    cardCode,
    issuedAt: cred.createdAt,
  };
}

/** Revoke the live credential, if any. Idempotent. */
export async function revokeQr(userId: string, actorUserId?: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    throw new NotFoundError("User", userId);
  }

  await prisma.qrCredential.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });

  await recordAudit({
    action: "qr_revoke",
    actorUserId,
    targetType: "user",
    targetId: userId,
  });
}

/** Metadata only — never the secret. For the admin UI. */
export async function getQrStatus(
  userId: string
): Promise<{ hasCredential: boolean; issuedAt: Date | null; lastUsedAt: Date | null }> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    throw new NotFoundError("User", userId);
  }

  const active = await prisma.qrCredential.findFirst({
    where: { userId, revokedAt: null },
    orderBy: { createdAt: "desc" },
  });

  return {
    hasCredential: Boolean(active),
    issuedAt: active?.createdAt ?? null,
    lastUsedAt: active?.lastUsedAt ?? null,
  };
}

/**
 * Find the card behind a scanned QR or a typed card code. Null when this system
 * never issued it — a card printed against another database, or a guess.
 */
export async function findCard(code: string) {
  const include = { user: { include: { role: { include: { permissions: true } }, teacher: true } } } as const;
  const text = (code ?? "").trim();

  if (text.startsWith(`${QR_PREFIX}:`)) {
    const rest = text.slice(QR_PREFIX.length + 1);
    const dot = rest.indexOf(".");
    const id = dot === -1 ? "" : rest.slice(0, dot);
    const secret = dot === -1 ? "" : rest.slice(dot + 1);
    if (!id || !secret) return null;
    const cred = await prisma.qrCredential.findUnique({ where: { secretHash: hashToken(secret) }, include });
    return cred && cred.id === id ? cred : null;
  }

  const typed = normaliseCardCode(text);
  if (!typed) return null;
  return prisma.qrCredential.findUnique({ where: { codeHash: hashToken(typed) }, include });
}

/**
 * Verify a scanned QR or a typed card code and open a session. Same result
 * shape as login(). Every refusal says why and names another way in.
 */
export async function qrLogin(code: string): Promise<LoginResult> {
  const cred = await findCard(code);

  if (!cred || !cred.user) {
    await recordAudit({ action: "qr_login_failed", detail: { reason: "unknown" } });
    throw new CardRefusedError(
      "card_unknown",
      `This card is not from this system — it may have been printed for an older setup. Please ${OTHER_WAY}, and ask the person who manages accounts for a new card.`,
    );
  }

  if (cred.revokedAt) {
    const newer = await prisma.qrCredential.findFirst({
      where: { userId: cred.userId, revokedAt: null, createdAt: { gt: cred.createdAt } },
      select: { createdAt: true },
    });
    await recordAudit({
      action: "qr_login_failed",
      targetType: "user",
      targetId: cred.userId,
      detail: { reason: newer ? "replaced" : "cancelled", credentialId: cred.id },
    });
    throw new CardRefusedError(
      "card_replaced",
      newer
        ? `This card no longer works — it was replaced by a newer card on ${onDay(newer.createdAt)}. Use the newest card, or ${OTHER_WAY}.`
        : `This card no longer works — it was cancelled on ${onDay(cred.revokedAt)}. Please ${OTHER_WAY}, and ask the person who manages accounts for a new card.`,
    );
  }

  if (!cred.user.isActive) {
    await recordAudit({ action: "qr_login_failed", targetType: "user", targetId: cred.userId, detail: { reason: "account_off" } });
    throw new CardRefusedError("account_off", "This account is switched off. Ask the person who manages accounts to switch it back on.");
  }

  const now = new Date();
  const rawToken = generateToken();
  const sessionTokenHash = hashToken(rawToken);

  await prisma.session.create({
    data: {
      tokenHash: sessionTokenHash,
      userId: cred.user.id,
      expiresAt: sessionExpiry(),
    },
  });

  await prisma.user.update({
    where: { id: cred.user.id },
    data: { lastLoginAt: now },
  });

  await prisma.qrCredential.update({
    where: { id: cred.id },
    data: { lastUsedAt: now },
  });

  await recordAudit({
    action: "qr_login",
    actorUserId: cred.user.id,
    targetType: "user",
    targetId: cred.user.id,
    detail: { credentialId: cred.id },
  });

  return {
    token: rawToken,
    user: toSafeUser(cred.user),
    permissions: Array.from(permissionSet(cred.user)),
  };
}
