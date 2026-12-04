import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDomain } from "./helpers.js";
import { hashPassword, verifyPassword } from "../src/auth/password.js";
import { closeDemoPasswords } from "../src/services/demoPasswords.js";

// Before the server is opened to the internet, no account may keep the public
// seeding password `<username>123` (dev/dev123, registrar/registrar123, ...).

async function account(username: string, password: string) {
  const role = await prisma.role.findUniqueOrThrow({ where: { key: "registrar" } });
  return prisma.user.create({
    data: { username, name: username, kind: "STAFF", roleId: role.id, passwordHash: await hashPassword(password), mustChangePassword: false },
  });
}

describe("closing the demo passwords", () => {
  beforeEach(resetDomain);

  it("a dry run lists who is on the demo password and changes nothing", async () => {
    await account("sara", "sara123");
    await account("asha", "a-real-password-9");
    const before = await prisma.user.findMany({ select: { username: true, passwordHash: true } });

    const r = await closeDemoPasswords({ apply: false });

    expect(r.onPattern.map((u) => u.username).sort()).toEqual(["dev", "sara"]);
    expect(r.changed).toEqual([]);
    expect(await prisma.user.findMany({ select: { username: true, passwordHash: true } })).toEqual(before);
  });

  it("gives each one a new one-time password, makes them choose their own, and ends their sign-ins", async () => {
    const sara = await account("sara", "sara123");
    await prisma.session.create({ data: { tokenHash: "t-sara", userId: sara.id, expiresAt: new Date(Date.now() + 86_400_000) } });

    const r = await closeDemoPasswords({ apply: true });

    expect(r.changed.map((c) => c.username).sort()).toEqual(["dev", "sara"]);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: sara.id } });
    expect(await verifyPassword("sara123", row.passwordHash)).toBe(false);
    const given = r.changed.find((c) => c.username === "sara")!.password;
    expect(given).toMatch(/^[2-9A-Z]{4}-[2-9A-Z]{4}-[2-9A-Z]{4}$/);
    expect(await verifyPassword(given, row.passwordHash)).toBe(true);
    expect(row.mustChangePassword).toBe(true);
    const s = await prisma.session.findFirstOrThrow({ where: { userId: sara.id } });
    expect(s.revokedAt).not.toBeNull();
    const audit = await prisma.auditLog.findFirst({ where: { action: "password_reset", targetId: sara.id } });
    expect(audit).not.toBeNull();
    expect(JSON.stringify(audit)).not.toContain(given);
  });

  it("refuses to touch an account that already has its own password", async () => {
    const asha = await account("asha", "a-real-password-9");
    await prisma.session.create({ data: { tokenHash: "t-asha", userId: asha.id, expiresAt: new Date(Date.now() + 86_400_000) } });

    await closeDemoPasswords({ apply: true });

    const row = await prisma.user.findUniqueOrThrow({ where: { id: asha.id } });
    expect(row.passwordHash).toBe(asha.passwordHash);
    expect(row.mustChangePassword).toBe(false);
    expect((await prisma.session.findFirstOrThrow({ where: { userId: asha.id } })).revokedAt).toBeNull();
  });

  it("a second run finds nobody left", async () => {
    await account("sara", "sara123");
    await closeDemoPasswords({ apply: true });
    const again = await closeDemoPasswords({ apply: false });
    expect(again.onPattern).toEqual([]);
  });
});
