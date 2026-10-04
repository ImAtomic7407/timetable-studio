import { prisma } from "../db/client.js";
import { ForbiddenError } from "./errors.js";
import { LOCKOUT_GUARD_KEYS } from "../auth/permissions.js";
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
    return result;
  });
}
