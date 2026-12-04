/**
 * Write sign-in cards to disk, filed by role.
 *
 *   npm run qr:cards                         # a card for everyone who has no working one
 *   npm run qr:cards -- --role teacher       # the same, one category only
 *   npm run qr:cards -- --user dev --replace # replace one lost card
 *   npm run qr:cards -- --replace            # re-cut everyone (every card in use stops working)
 *   npm run qr:cards -- --sheets             # redraw the printable sheets only
 *   npm run qr:cards -- --out /somewhere/else
 *
 * Issuing a card REVOKES the person's previous one — the plaintext exists only
 * inside the SVG, so a lost card is replaced, never re-printed. That used to be
 * the default for every run, and it is how cards people were holding stopped
 * working without anyone noticing. Now nothing that works is replaced unless
 * `--replace` says so, and the run lists who it replaced. `npm run qr:check`
 * says which printed cards the database still accepts.
 *
 * The written folder is credential material: it is git-ignored, and the
 * manifest deliberately records who and when, never the payload.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { prisma } from "../src/db/client.js";
import { issueQr } from "../src/services/qr.js";
import { cardSvg, sheetHtml, indexHtml, type CardPerson } from "./lib/qrCard.mjs";
import { readManifest, type ManifestRow } from "./lib/cardHealth.mjs";
import { rebuildSheets } from "./lib/sheets.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

function arg(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i === -1 ? undefined : process.argv[i + 1];
}

async function main() {
  const outDir = path.resolve(arg("--out") ?? path.join(here, "..", "qr-cards"));
  const onlyRole = arg("--role");
  const onlyUser = arg("--user");
  /** Replacing a working card is never the default: it silently kills the card someone holds. */
  const replace = process.argv.includes("--replace");
  const onlyMissing = !replace;
  const sheetsOnly = process.argv.includes("--sheets");

  /** Every role's printed name, for the headings on the sheets. */
  const roleNames: Record<string, string> = Object.fromEntries(
    (await prisma.role.findMany()).map((r) => [r.key, r.name]),
  );

  /**
   * Redraw the sheets from the cards already on disk and stop. Nothing is
   * issued, so every card anyone is holding keeps working — this is the repair
   * for a sheet left showing a code that was replaced one person at a time.
   */
  if (sheetsOnly) {
    const manifest = readManifest(outDir);
    const rebuilt = rebuildSheets(outDir, manifest, roleNames);
    const groups = rebuilt.map((roleKey) => ({
      roleKey,
      roleName: roleNames[roleKey] ?? roleKey,
      count: manifest.filter((m) => m.role === roleKey).length,
    }));
    fs.writeFileSync(path.join(outDir, "index.html"), indexHtml(groups, new Date().toISOString()));
    console.log(
      rebuilt.length === 0
        ? `No cards in ${outDir} to redraw.`
        : `Redrew ${rebuilt.length} sheet(s) from the cards in ${outDir}: ${rebuilt.join(", ")}. Nothing was re-issued.`,
    );
    return;
  }

  /**
   * `--user` and `--missing` replace one card at a time; every other card on
   * disk keeps working, so the folders they live in must survive the run.
   */
  const narrow = Boolean(onlyUser) || !replace;

  const users = await prisma.user.findMany({
    where: {
      isActive: true,
      // Students print their student code from Student QR codes; it is their one card.
      kind: { not: "STUDENT" },
      ...(onlyRole ? { role: { key: onlyRole } } : {}),
      ...(onlyUser ? { username: onlyUser } : {}),
      ...(onlyMissing ? { qrCredentials: { none: { revokedAt: null } } } : {}),
    },
    include: { role: true },
    orderBy: [{ role: { key: "asc" } }, { username: "asc" }],
  });

  if (users.length === 0) {
    const exists = onlyUser && (await prisma.user.count({ where: { username: onlyUser, isActive: true } })) > 0;
    if (onlyUser && exists) {
      console.log(`${onlyUser} already has a working card, so nothing was changed.`);
      console.log(`If that card is lost, replace it with: npm run qr:cards -- --user ${onlyUser} --replace`);
    } else if (onlyUser) console.log(`No active account called "${onlyUser}".`);
    else if (onlyMissing) console.log("Everyone already has a working card. Nothing was changed.");
    else if (onlyRole) console.log(`No active users with role "${onlyRole}".`);
    else console.log("No active users. Run `npm run db:seed` and `npm run users:provision` first.");
    return;
  }

  fs.mkdirSync(outDir, { recursive: true });
  const byRole = new Map<string, CardPerson[]>();

  const credentialIds = new Map<string, string>();

  for (const u of users) {
    const { payload, cardCode, credentialId } = await issueQr(u.id);
    const person: CardPerson = {
      username: u.username,
      name: u.name,
      roleKey: u.role.key,
      roleName: u.role.name,
      payload,
      cardCode,
    };
    credentialIds.set(u.username, credentialId);
    const list = byRole.get(u.role.key) ?? [];
    list.push(person);
    byRole.set(u.role.key, list);
  }

  const manifestPath = path.join(outDir, "manifest.json");
  const rewritten = new Set(users.map((u) => u.username));

  /**
   * A card that is no longer valid must not be left lying in the folder looking
   * like one, so every category being written is cleared first — and on a full
   * run, categories that no longer have anyone in them go too. A narrow run
   * (`--user`, `--missing`) replaces single files instead: the rest of the
   * folder is still valid and must not be thrown away.
   */
  const kept: ManifestRow[] = [];
  for (const row of readManifest(outDir)) {
    if (rewritten.has(row.username)) continue; // rewritten below
    if (narrow) { kept.push(row); continue; }
    if (!onlyRole || byRole.has(row.role)) continue; // that whole category is being re-cut
    kept.push(row);
  }

  if (!narrow) {
    for (const entry of fs.readdirSync(outDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const stale = onlyRole ? byRole.has(entry.name) : !byRole.has(entry.name);
      const regenerating = byRole.has(entry.name);
      if (stale || regenerating) fs.rmSync(path.join(outDir, entry.name), { recursive: true, force: true });
    }
  }

  const manifest: ManifestRow[] = [...kept];

  for (const [roleKey, people] of byRole) {
    const roleDir = path.join(outDir, roleKey);
    fs.mkdirSync(roleDir, { recursive: true });
    const cards: string[] = [];

    for (const p of people) {
      const svg = cardSvg(p);
      cards.push(svg);
      fs.writeFileSync(path.join(roleDir, `${p.username}.svg`), svg);
      manifest.push({
        username: p.username,
        name: p.name,
        role: roleKey,
        file: `${roleKey}/${p.username}.svg`,
        credentialId: credentialIds.get(p.username),
      });
    }

    // A narrow run must not overwrite the category's printable sheet — the
    // other cards on it are still valid. Those people get their own one-up page.
    if (narrow) {
      for (let i = 0; i < people.length; i++) {
        const sheet = sheetHtml(people[i].roleName, [people[i]], [cards[i]]);
        fs.writeFileSync(path.join(roleDir, `${people[i].username}.html`), sheet);
      }
      // The category sheet still shows the code these people had a moment ago,
      // and it is what the index links to — redraw it from the cards now on
      // disk so nobody prints a revoked one.
      rebuildSheets(outDir, manifest, roleNames, [roleKey]);
    } else {
      fs.writeFileSync(path.join(roleDir, "index.html"), sheetHtml(people[0].roleName, people, cards));
    }
    console.log(`  ${roleKey}: ${people.length} card${people.length === 1 ? "" : "s"} -> ${path.relative(process.cwd(), roleDir)}`);
  }

  // The index covers every category still on disk, not only the ones just written.
  const groups = [...new Set(manifest.map((m) => m.role))].sort().map((roleKey) => ({
    roleKey,
    roleName: byRole.get(roleKey)?.[0]?.roleName ?? roleKey,
    count: manifest.filter((m) => m.role === roleKey).length,
  }));

  const issuedAt = new Date().toISOString();
  fs.writeFileSync(path.join(outDir, "index.html"), indexHtml(groups, issuedAt));
  fs.writeFileSync(
    manifestPath,
    JSON.stringify({ issuedAt, cards: manifest }, null, 2) + "\n",
  );

  console.log(`\n${users.length} card${users.length === 1 ? "" : "s"} written to ${outDir}`);
  if (narrow) {
    console.log(
      replace
        ? `Replaced: ${users.map((u) => u.username).join(", ")}. Their old cards no longer work; every other card still does.`
        : `New cards for: ${users.map((u) => u.username).join(", ")}. No working card was replaced.`,
    );
    for (const u of users) console.log(`  print: ${u.role.key}/${u.username}.html`);
  } else {
    console.log("Open index.html to print a category. Previous cards are now revoked.");
  }
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
