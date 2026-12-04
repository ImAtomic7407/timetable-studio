import { prisma } from "../db/client.js";
import { ForbiddenError } from "./errors.js";
import { LOCKOUT_GUARD_KEYS, SELF_SERVICE_KEYS } from "../auth/permissions.js";
import type { Prisma } from "@prisma/client";

/**
 * The one invariant that keeps the system from locking itself out: at least one
 * ACTIVE user must hold each lockout-guard permission (users.manage,
 * roles.manage). Rather than reason about every mutation up front, we run the
 * write inside a transaction and then re-count holders — if any guard key has
 * dropped to zero, we throw, and the transaction rolls the whole change back.
 * This makes deactivating a user, moving them to another role, stripping a
 * role's permissions, or deleting a role all safe by the same mechanism.
 */
export async function withLockoutGuard<T>(
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    const result = await work(tx);
    await assertNoLockout(tx);
    return result;
  });
}

/** The lockout check on its own, for a transaction that is already open (undo). */
export async function assertNoLockout(tx: Prisma.TransactionClient) {
  for (const key of LOCKOUT_GUARD_KEYS) {
    const holders = await tx.user.count({
      where: { isActive: true, role: { permissions: { some: { permissionKey: key } } } },
    });
    if (holders === 0) {
      throw new ForbiddenError(
        `Refused: this would leave no active account able to "${key}". There must always be a way to manage access.`,
      );
    }
  }
}

/**
 * The second invariant: power only goes down. Someone may give a role, write a
 * role or act on an account only when it is **strictly below** their own role:
 * its power (permissions without the self-service ones) is a proper part of
 * theirs. An equal role is refused too, so a registrar can never make, edit or
 * act as another registrar. The system role (the developer) is above every
 * other role and nothing is above it, so only the developer touches developer
 * accounts. Scripts and seeding (no actor) skip the check.
 */
export type Holder = { isSystem: boolean; keys: Set<string> };

const SELF = new Set<string>(SELF_SERVICE_KEYS);

export function powerOf(keys: Iterable<string>): Set<string> {
  return new Set([...keys].filter((k) => !SELF.has(k)));
}

/** True when `lower` is strictly below `upper`. The developer may act on everything, other developers included. */
export function isBelow(lower: Holder, upper: Holder): boolean {
  if (upper.isSystem) return true;
  if (lower.isSystem) return false;
  const low = powerOf(lower.keys);
  const up = powerOf(upper.keys);
  return low.size < up.size && [...low].every((k) => up.has(k));
}

const holderSelect = { isSystem: true, permissions: { select: { permissionKey: true } } } as const;
const toHolder = (r: { isSystem: boolean; permissions: { permissionKey: string }[] }): Holder =>
  ({ isSystem: r.isSystem, keys: new Set(r.permissions.map((p) => p.permissionKey)) });

export async function holderOfUser(userId: string, db: Prisma.TransactionClient = prisma): Promise<Holder> {
  const u = await db.user.findUnique({ where: { id: userId }, select: { role: { select: holderSelect } } });
  if (!u) throw new ForbiddenError();
  return toHolder(u.role);
}

export async function holderOfRole(roleId: string, db: Prisma.TransactionClient = prisma): Promise<Holder | null> {
  const r = await db.role.findUnique({ where: { id: roleId }, select: holderSelect });
  return r ? toHolder(r) : null;
}

/** Refuses unless `lower` is strictly below `actor`, naming what the actor lacks when it can. */
export function refuseUnlessBelow(lower: Holder, actor: Holder, what: string) {
  if (isBelow(lower, actor)) return;
  if (lower.isSystem) throw new ForbiddenError("Only the developer can do that with the developer role");
  const up = powerOf(actor.keys);
  const beyond = [...powerOf(lower.keys)].filter((k) => !up.has(k));
  throw new ForbiddenError(beyond.length
    ? `Your own role cannot ${beyond.join(", ")}, so you cannot ${what}`
    : `That is as strong as your own role. You can only ${what} for roles below yours`);
}

/** A set of permissions (a role being made or written) must be strictly below the actor. */
export async function assertKeysBelow(keys: Iterable<string>, actorUserId?: string, what = "give it to anyone") {
  if (!actorUserId) return;
  refuseUnlessBelow({ isSystem: false, keys: new Set(keys) }, await holderOfUser(actorUserId), what);
}

/** A role (to give, rename or delete) must be strictly below the actor. A missing role is reported by the caller. */
export async function assertRoleBelow(roleId: string, actorUserId?: string, what = "give it to anyone") {
  if (!actorUserId) return;
  const [role, actor] = await Promise.all([holderOfRole(roleId), holderOfUser(actorUserId)]);
  if (role) refuseUnlessBelow(role, actor, what);
}

/**
 * Acting on another account (edit, switch off, reset, view as, see its card):
 * its role must be strictly below the actor's. Acting on yourself is left to
 * the caller, which refuses what may not be done to oneself.
 */
export async function assertCanActOn(targetUserId: string, actorUserId?: string) {
  if (!actorUserId || actorUserId === targetUserId) return;
  const [actor, target] = await Promise.all([holderOfUser(actorUserId), holderOfUser(targetUserId)]);
  if (!isBelow(target, actor)) {
    throw new ForbiddenError(target.isSystem
      ? "Only the developer can change or act as a developer account"
      : "This account's role is not below yours, so you cannot change it or act as it");
  }
}
