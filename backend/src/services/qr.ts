import { prisma } from "../db/client.js";
import { randomUUID } from "node:crypto";
import { CardRefusedError, ConflictError, NotFoundError } from "./errors.js";
import { recordAudit } from "./audit.js";
import { generateToken, hashToken, sessionExpiry } from "../auth/tokens.js";
import { currentKeyVersion, deriveCode, deriveSecret, hasKey } from "../auth/qrKeys.js";
import { cardSessionUser, permissionSet, type LoginResult } from "./auth.js";
import { rememberDevice } from "./birthCheck.js";

/** The wire format. Version prefix so a future format can coexist. */
export const QR_PREFIX = "CTS1";

/**
 * The short code printed under the QR, for when there is no camera or the code
 * will not scan. No 0/O, 1/I/L — nothing that reads as something else. Twelve
 * characters from 31 is about 59 bits, far past guessing at ten tries a minute.
 */
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const CODE_LENGTH = 12;

function formatCode(raw: string): string {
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
const STUDENT_CARD = "Students sign in with their student QR code, the same one scanned in class. Make a new one on Student QR codes";
const onDay = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export type IssuedCard = { credentialId: string; payload: string; cardCode: string; issuedAt: Date };

const secretOf = (payload: string) => payload.slice(payload.indexOf(".") + 1);

/** The card of a credential made with a key: the QR text and the typed code. */
function cardOf(id: string, keyVersion: number, issuedAt: Date): IssuedCard {
  return {
    credentialId: id,
    payload: `${QR_PREFIX}:${id}.${deriveSecret(keyVersion, id)}`,
    cardCode: formatCode(deriveCode(keyVersion, id, CODE_ALPHABET, CODE_LENGTH)),
    issuedAt,
  };
}

/**
 * Issue (or re-issue) a user's QR credential. Revokes any live one first, so a
 * person has exactly one valid card. The card is made from the card key and the
 * credential's id, so it can be shown again later (`viewQr`); nothing secret is
 * stored. Two people issuing at once are put in a line by a lock on the user.
 */
export async function issueQr(userId: string, actorUserId?: string): Promise<IssuedCard> {
  const id = randomUUID();
  const keyVersion = currentKeyVersion();
  const card = cardOf(id, keyVersion, new Date());
  const cred = await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string; kind: string }[]>`SELECT "id", "kind"::text AS "kind" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
    if (!locked.length) throw new NotFoundError("User", userId);
    // A student's one card is their student QR code (studentPass.ts); a second card would be a second way in.
    if (locked[0].kind === "STUDENT") throw new ConflictError(STUDENT_CARD);
    await tx.qrCredential.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
    return tx.qrCredential.create({
      data: {
        id,
        userId,
        keyVersion,
        secretHash: hashToken(secretOf(card.payload)),
        codeHash: hashToken(normaliseCardCode(card.cardCode)!),
        issuedByUserId: actorUserId ?? null,
      },
    });
  });

  await recordAudit({ action: "qr_issue", actorUserId, targetType: "user", targetId: userId, detail: { credentialId: cred.id } });
  return { ...card, issuedAt: cred.createdAt };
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

export type QrStatus = {
  hasCredential: boolean;
  issuedAt: Date | null;
  lastUsedAt: Date | null;
  /** The card can be shown again. False for a card made before that was possible. */
  canShow: boolean;
};

/**
 * The live card of a user, shown again: for the person themselves or someone
 * allowed to help them. Null when there is no live card or it cannot be made
 * again (made before this existed, or its key is gone). Looking at someone
 * else's card is written to the audit log.
 */
export async function viewQr(userId: string, actorUserId?: string): Promise<IssuedCard | null> {
  const active = await prisma.qrCredential.findFirst({ where: { userId, revokedAt: null }, orderBy: { createdAt: "desc" } });
  if (!active || active.keyVersion == null || !hasKey(active.keyVersion)) return null;
  const card = cardOf(active.id, active.keyVersion, active.createdAt);
  // A wrong key would make a card that does not work: say "cannot show" instead.
  if (hashToken(secretOf(card.payload)) !== active.secretHash) return null;
  if (actorUserId && actorUserId !== userId) {
    await recordAudit({ action: "qr_view", actorUserId, targetType: "user", targetId: userId, detail: { credentialId: active.id } });
  }
  return card;
}

/** Metadata only — never the secret. For the admin UI. */
export async function getQrStatus(userId: string): Promise<QrStatus> {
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
    canShow: Boolean(active && active.keyVersion != null && hasKey(active.keyVersion)),
  };
}

/**
 * Find the card behind a scanned QR or a typed card code. Null when this system
 * never issued it — a card printed against another database, or a guess.
 */
export async function findCard(code: string) {
  const include = { user: { include: { role: { include: { permissions: true } }, teacherAccount: { include: { teacher: { select: { employeeCode: true } } } } } } } as const;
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
export async function qrLogin(code: string, deviceHash: string | null = null): Promise<LoginResult> {
  const cred = await findCard(code);

  if (!cred || !cred.user) {
    await recordAudit({ action: "qr_login_failed", detail: { reason: "unknown" } });
    throw new CardRefusedError(
      "card_unknown",
      `This card is not from this system — it may have been printed for an older setup. Please ${OTHER_WAY}, and ask the person who manages accounts for a new card.`,
    );
  }

  if (cred.user.kind === "STUDENT") {
    // A card made for a student before their class QR code became their sign-in. It never opens the portal again.
    await recordAudit({ action: "qr_login_failed", targetType: "user", targetId: cred.userId, detail: { reason: "student_old_card", credentialId: cred.id } });
    throw new CardRefusedError(
      "card_replaced",
      "This card no longer works. Students now sign in with their student QR code, the same one scanned in class. If you do not have it, ask the office.",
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
      method: "card",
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

  const markKey = await rememberDevice(cred.user.id, deviceHash);
  return {
    token: rawToken,
    user: cardSessionUser(cred.user),
    permissions: Array.from(permissionSet(cred.user)),
    ...(markKey && { markKey }),
  };
}
