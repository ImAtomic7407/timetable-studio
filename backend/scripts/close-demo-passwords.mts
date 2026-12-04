/**
 * Close the demo passwords before the server is reachable from the internet.
 *
 *   npm run passwords:close-demo              # list who is still on <username>123 (changes nothing)
 *   npm run passwords:close-demo -- --yes     # give each a one-time password
 *
 * dev/dev123, registrar/registrar123 and the imported teachers' <name>123 are
 * public knowledge. With --yes each such account gets a one-time password
 * (7KQ2-M9PX-4HTR), must choose its own at the next sign-in, and its open
 * sign-ins end. The new passwords are written ONLY to a private file
 * (~/.timetable-studio/new-passwords-<time>.txt, folder 0700, file 0600) and are
 * never printed: hand each one to its person, then delete the file.
 *
 * After --yes, restart the server so its read cache starts clean.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { prisma } from "../src/db/client.js";
import { closeDemoPasswords } from "../src/services/demoPasswords.js";

async function main() {
  const apply = process.argv.includes("--yes");
  const url = new URL(process.env.DATABASE_URL ?? "postgresql://unset@unset/unset");
  console.log(`Database: ${url.hostname}:${url.port || "5432"}${url.pathname}`);

  const r = await closeDemoPasswords({ apply });
  console.log(`Checked ${r.checked} accounts; ${r.onPattern.length} still on the demo password.`);
  if (!apply) {
    for (const u of r.onPattern) console.log(`  ${u.username}`);
    if (r.onPattern.length) console.log("Run again with --yes to give them one-time passwords.");
    return;
  }
  if (!r.changed.length) return;

  const dir = path.join(os.homedir(), ".timetable-studio");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = path.join(dir, `new-passwords-${stamp}.txt`);
  const lines = [
    "One-time passwords (each person must choose their own at the next sign-in).",
    "Hand each one to its person, then delete this file.",
    "",
    ...r.changed.map((c) => `${c.username.padEnd(20)} ${c.password}   ${c.name}`),
    "",
  ];
  fs.writeFileSync(file, lines.join("\n"), { mode: 0o600 });
  console.log(`Changed ${r.changed.length}. New passwords are in ${file} (only you can read it).`);
}

main()
  .catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
