/**
 * Give every person in the database a login.
 *
 * The seed creates exactly one account (`dev`) because curriculum data is the
 * admin UI's job, not the seed's. Once teachers exist — imported through the app
 * with `VITE_BACKEND_DOMAINS=teachers`, or created in the UI — this hands each of
 * them an account so they can sign in and be issued a card. Safe to re-run: it
 * only ever fills gaps, and never touches an existing account's password.
 *
 *   npm run users:provision
 */
import { prisma } from "../src/db/client.js";
import { createAccount } from "../src/services/accounts.js";
import { defaultPasswordFor, hashPassword } from "../src/auth/password.js";

/**
 * The employee code is the username: it is already unique, already free of
 * titles, and it is what the app derives its usernames from — so the same person
 * is `anas` whichever side you sign in on.
 */
function usernameFor(employeeCode: string, name: string): string {
  const fromCode = employeeCode.toLowerCase().replace(/[^a-z0-9]+/g, "");
  if (fromCode) return fromCode;
  const stripped = name.replace(/^(dr|mr|mrs|ms|fr|sr|prof)\.?\s+/i, "");
  return stripped.toLowerCase().replace(/[^a-z0-9]+/g, "") || "user";
}

async function uniqueUsername(base: string, taken: Set<string>): Promise<string> {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

async function main() {
  const roles = await prisma.role.findMany();
  const roleByKey = new Map(roles.map((r) => [r.key, r] as const));
  const teacherRole = roleByKey.get("teacher");
  const registrarRole = roleByKey.get("registrar");
  if (!teacherRole || !registrarRole) {
    throw new Error("Default roles are missing — run `npm run db:seed` first.");
  }

  const existing = await prisma.user.findMany({ select: { username: true } });
  const taken = new Set(existing.map((u) => u.username));
  let created = 0;

  // The registrar is a standing account with no teacher behind it.
  if (!taken.has("registrar")) {
    await createAccount(
      { username: "registrar", name: "Registrar", roleId: registrarRole.id, passwordHash: await hashPassword(defaultPasswordFor("registrar")), owner: { kind: "STAFF", designation: "Registrar" } },
      { id: true },
    );
    taken.add("registrar");
    created++;
    console.log("  created registrar / registrar123");
  }

  const teachers = await prisma.teacher.findMany({
    where: { account: null },
    orderBy: { name: "asc" },
  });

  for (const t of teachers) {
    const username = await uniqueUsername(usernameFor(t.employeeCode, t.name), taken);
    await createAccount(
      { username, name: t.name, roleId: teacherRole.id, passwordHash: await hashPassword(defaultPasswordFor(username)), owner: { kind: "TEACHER", teacherId: t.id } },
      { id: true },
    );
    taken.add(username);
    created++;
    console.log(`  created ${username} / ${defaultPasswordFor(username)}  (${t.name})`);
  }

  const total = await prisma.user.count();
  console.log(
    created === 0
      ? `Nothing to do — all ${total} people already have accounts.`
      : `Created ${created} account${created === 1 ? "" : "s"}. ${total} in total.`,
  );
  if (teachers.length === 0 && created === 0) {
    console.log("(No teachers in the database yet — import them first, then run this again.)");
  }
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
