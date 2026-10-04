/**
 * Say which printed cards the database still accepts.
 *
 *   npm run qr:check
 *   npm run qr:check -- --out /somewhere/else
 *
 * Reads nothing secret: the manifest holds credential ids, never payloads.
 * Exits 1 when something on disk would be refused at the reader, so this can
 * sit in a pre-print check.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { prisma } from "../src/db/client.js";
import { cardHealth } from "./lib/cardHealth.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

function arg(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i === -1 ? undefined : process.argv[i + 1];
}

async function main() {
  const outDir = path.resolve(arg("--out") ?? path.join(here, "..", "qr-cards"));
  const health = await cardHealth(prisma, outDir);

  console.log(`Cards in ${outDir}`);
  console.log(`  ${health.live.length} still valid`);

  if (health.dead.length > 0) {
    console.log(`\n  ${health.dead.length} REFUSED AT SIGN-IN — the card was re-issued somewhere else:`);
    for (const r of health.dead) console.log(`    ${r.username.padEnd(20)} ${r.file}`);
    console.log(`\n  Reprint just these:`);
    for (const r of health.dead) console.log(`    npm run qr:cards -- --user ${r.username} --replace`);
  }

  if (health.unknown.length > 0) {
    console.log(`\n  ${health.unknown.length} cannot be checked (printed before the manifest recorded ids):`);
    for (const r of health.unknown) console.log(`    ${r.username.padEnd(20)} ${r.file}`);
  }

  if (health.accountsWithoutCard.length > 0) {
    console.log(`\n  ${health.accountsWithoutCard.length} account(s) have no live card at all:`);
    console.log(`    ${health.accountsWithoutCard.join(", ")}`);
    console.log(`    npm run qr:cards`);
  }

  if (health.dead.length === 0 && health.unknown.length === 0 && health.accountsWithoutCard.length === 0) {
    console.log("\n  Everything on disk works and everyone has a card.");
  }

  process.exitCode = health.dead.length > 0 ? 1 : 0;
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
