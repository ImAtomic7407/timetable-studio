import { prisma } from "../db/client.js";
import { defaultPasswordFor, hashPassword, oneTimePassword, verifyPassword } from "../auth/password.js";
import { recordAudit } from "./audit.js";

/**
 * Before the server is reachable from the internet, no account may keep the
 * public seeding password `<username>123` (dev/dev123, registrar/registrar123,
 * the imported teachers). Each one found gets a one-time password, must choose
 * its own at the next sign-in, and every open sign-in of it ends.
 *
 * The new passwords are returned to the caller only (the script writes them to
 * a private file); they never reach the audit log or the system log.
 */

export type DemoAccount = { id: string; username: string; name: string };
export type DemoPasswordResult = {
  checked: number;
  onPattern: DemoAccount[];
  changed: (DemoAccount & { password: string })[];
};

async function onPattern(username: string, hash: string): Promise<boolean> {
  try {
    return await verifyPassword(defaultPasswordFor(username), hash);
  } catch {
    return false;
  }
}

export async function closeDemoPasswords(opts: { apply: boolean }): Promise<DemoPasswordResult> {
  const users = await prisma.user.findMany({ select: { id: true, username: true, name: true, passwordHash: true }, orderBy: { username: "asc" } });
  const found: DemoAccount[] = [];
  for (const u of users) {
    if (await onPattern(u.username, u.passwordHash)) found.push({ id: u.id, username: u.username, name: u.name });
  }
  const changed: DemoPasswordResult["changed"] = [];
  if (opts.apply) {
    for (const u of found) {
      const password = oneTimePassword();
      const passwordHash = await hashPassword(password);
      // updateMany: changes only these two fields and reads nothing back.
      await prisma.$transaction([
        prisma.user.updateMany({ where: { id: u.id }, data: { passwordHash, mustChangePassword: true } }),
        prisma.session.updateMany({ where: { userId: u.id, revokedAt: null }, data: { revokedAt: new Date() } }),
      ]);
      await recordAudit({ action: "password_reset", actorUserId: null, targetType: "user", targetId: u.id, detail: { via: "close-demo-passwords" } });
      changed.push({ ...u, password });
    }
  }
  return { checked: users.length, onPattern: found, changed };
}
