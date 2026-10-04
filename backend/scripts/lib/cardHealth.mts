/**
 * Are the cards sitting in `qr-cards/` still the cards the database accepts?
 *
 * Issuing a card anywhere — this script, the Settings page, the Users page —
 * revokes the person's previous one. The SVG on disk does not change and does
 * not know, so a card that was printed weeks ago scans perfectly and is then
 * refused. That reads as a broken reader, and people chase the camera for an
 * hour before anyone suspects the credential.
 *
 * The manifest therefore records which credential each printed card carries
 * (the id only — never the secret), and this compares those ids against the
 * live rows.
 */
import fs from "node:fs";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";

export type ManifestRow = {
  username: string;
  name: string;
  role: string;
  file: string;
  /** Added 2026-09-16. Rows written before that have none, and can't be checked. */
  credentialId?: string;
};

export type CardHealth = {
  /** Printed cards whose credential has been revoked or deleted since. */
  dead: ManifestRow[];
  /** Printed cards still good. */
  live: ManifestRow[];
  /** Cards written before the manifest recorded credential ids. */
  unknown: ManifestRow[];
  /** Active accounts with no live credential at all — nothing to print yet. */
  accountsWithoutCard: string[];
};

export function readManifest(outDir: string): ManifestRow[] {
  const file = path.join(outDir, "manifest.json");
  if (!fs.existsSync(file)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as { cards?: ManifestRow[] };
    return parsed.cards ?? [];
  } catch {
    return [];
  }
}

export async function cardHealth(prisma: PrismaClient, outDir: string): Promise<CardHealth> {
  const rows = readManifest(outDir);

  const liveCreds = await prisma.qrCredential.findMany({
    where: { revokedAt: null },
    select: { id: true, userId: true },
  });
  const liveIds = new Set(liveCreds.map((c) => c.id));

  const dead: ManifestRow[] = [];
  const live: ManifestRow[] = [];
  const unknown: ManifestRow[] = [];

  for (const row of rows) {
    // A row whose file was removed is not a card anyone can hold.
    if (!fs.existsSync(path.join(outDir, row.file))) continue;
    if (!row.credentialId) unknown.push(row);
    else if (liveIds.has(row.credentialId)) live.push(row);
    else dead.push(row);
  }

  const withCard = new Set(liveCreds.map((c) => c.userId));
  const accounts = await prisma.user.findMany({
    where: { isActive: true },
    select: { id: true, username: true },
    orderBy: { username: "asc" },
  });
  const accountsWithoutCard = accounts.filter((u) => !withCard.has(u.id)).map((u) => u.username);

  return { dead, live, unknown, accountsWithoutCard };
}

/** One short line per problem, for a startup banner. Empty when all is well. */
export function cardHealthWarnings(health: CardHealth): string[] {
  const out: string[] = [];
  if (health.dead.length > 0) {
    const names = health.dead.map((r) => r.username).join(", ");
    out.push(
      `${health.dead.length} printed card(s) no longer work — someone re-issued for: ${names}. ` +
        `If one of them is lost too: npm run qr:cards -- --user ${health.dead[0].username} --replace`,
    );
  }
  if (health.accountsWithoutCard.length > 0) {
    out.push(
      `${health.accountsWithoutCard.length} account(s) have no live card ` +
        `(${health.accountsWithoutCard.join(", ")}). Run: npm run qr:cards`,
    );
  }
  if (health.unknown.length > 0) {
    out.push(
      `${health.unknown.length} printed card(s) predate card checking and cannot be verified. ` +
        `Replace them to be sure: npm run qr:cards -- --replace`,
    );
  }
  return out;
}
