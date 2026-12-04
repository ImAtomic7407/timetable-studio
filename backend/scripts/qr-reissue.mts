/**
 * Re-issue the sign-in cards that can no longer be shown on screen.
 *
 *   npm run qr:reissue                    # list who would get a new card (changes nothing)
 *   npm run qr:reissue -- --yes           # make the new cards
 *   npm run qr:reissue -- --except dev,sara   # leave more people out (default: dev)
 *
 * Cards made before the card key existed cannot be shown again: the screen can
 * only say "make a new one". This makes that new one for everybody at once, so
 * from then on "Show card" works for all of them. Each person's old card stops
 * working the moment their new one is made: printed cards of those people must
 * be printed again. Nothing is written to disk and no card is printed here: the
 * cards are shown from the Users & roles page, and every re-issue is in the
 * audit log. A switched-off account gets its old card cancelled, not a new one.
 *
 * It refuses to run unless the card key is in place, because a card made
 * without it could not be shown again and the whole run would be wasted.
 */
import { prisma } from "../src/db/client.js";
import { currentKeyVersion, hasKey } from "../src/auth/qrKeys.js";
import { issueQr, revokeQr, viewQr } from "../src/services/qr.js";

function arg(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i === -1 ? undefined : process.argv[i + 1];
}

const legacy = { revokedAt: null, keyVersion: null } as const;

async function main() {
  const apply = process.argv.includes("--yes");
  const except = new Set((arg("--except") ?? "dev").split(",").map((s) => s.trim()).filter(Boolean));

  const url = new URL(process.env.DATABASE_URL ?? "postgresql://unset@unset/unset");
  console.log(`Database: ${url.hostname}:${url.port || "5432"}${url.pathname}`);
  if (!hasKey(currentKeyVersion())) {
    console.error("The card key is not in place (QR_KEY, or ~/.timetable-studio/qr-keys.json). Nothing was changed.");
    process.exitCode = 1;
    return;
  }

  const users = await prisma.user.findMany({
    where: { isActive: true, kind: { not: "STUDENT" }, username: { notIn: [...except] }, qrCredentials: { some: legacy } },
    include: { role: true },
    orderBy: [{ role: { key: "asc" } }, { username: "asc" }],
  });
  const switchedOff = await prisma.user.findMany({
    where: { isActive: false, kind: { not: "STUDENT" }, username: { notIn: [...except] }, qrCredentials: { some: legacy } },
    select: { id: true },
  });

  const byRole = new Map<string, number>();
  for (const u of users) byRole.set(u.role.key, (byRole.get(u.role.key) ?? 0) + 1);
  console.log(`Left out: ${[...except].join(", ") || "nobody"}`);
  console.log(`Cards that cannot be shown again: ${users.length}${users.length ? ` (${[...byRole].map(([r, n]) => `${r} ${n}`).join(", ")})` : ""}`);
  if (switchedOff.length) console.log(`Switched-off accounts with an old card (it will be cancelled): ${switchedOff.length}`);

  if (!users.length && !switchedOff.length) return;
  if (!apply) {
    console.log("Nothing was changed. Run again with --yes to make the new cards.");
    return;
  }

  // The log says who did it: the dev account when there is one.
  const actor = await prisma.user.findUnique({ where: { username: "dev" }, select: { id: true } });
  let done = 0;
  const failed: string[] = [];
  for (const u of users) {
    try {
      await issueQr(u.id, actor?.id);
      // The point of the run: the card must now be showable. Anything else is reported, not hidden.
      if (!(await viewQr(u.id))) throw new Error("the new card cannot be shown again");
      done += 1;
    } catch (e) {
      failed.push(`${u.username}: ${e instanceof Error ? e.message : "failed"}`);
    }
  }
  for (const u of switchedOff) await revokeQr(u.id, actor?.id);

  console.log(`Made ${done} new card${done === 1 ? "" : "s"}. Their old cards no longer work; open Users & roles and choose "QR card" to show or print one.`);
  if (switchedOff.length) console.log(`Cancelled ${switchedOff.length} old card${switchedOff.length === 1 ? "" : "s"} of switched-off accounts.`);
  if (failed.length) {
    console.error(`Not made for ${failed.length}:\n  ${failed.join("\n  ")}`);
    process.exitCode = 1;
  }
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
