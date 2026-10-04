import { prisma } from "../db/client.js";
import { NotFoundError, ForbiddenError, ConflictError, ValidationError, mapPrismaError } from "./errors.js";
import { recordAudit } from "./audit.js";
import { withLockoutGuard } from "./access.js";
import { ALL_PERMISSION_KEYS, DEV_ONLY_KEYS } from "../auth/permissions.js";

/**
 * Roles are DYNAMIC (behind `roles.manage`): the dev creates, renames, deletes
 * and re-permissions them. Two invariants keep the system safe:
 *   - the seeded `dev` role is `isSystem` — it cannot be deleted, and its
 *     permission set cannot be edited (it is, by definition, everything);
 *   - no change may leave zero active users able to manage access — enforced by
 *     withLockoutGuard, which rolls the change back if it would.
 */

const roleShape = {
  id: true, key: true, name: true, description: true, isSystem: true, createdAt: true, updatedAt: true,
  permissions: { select: { permissionKey: true } },
  _count: { select: { users: true } },
} as const;

// Flatten permissions to a plain string[] for the client.
type RawRole = Awaited<ReturnType<typeof prisma.role.findFirst>> extends never ? never : any;
function shape(role: RawRole) {
  const { permissions, _count, ...rest } = role;
  return { ...rest, userCount: _count.users, permissions: permissions.map((p: { permissionKey: string }) => p.permissionKey) };
}

export async function listRoles() {
  const rows = await prisma.role.findMany({ select: roleShape, orderBy: { name: "asc" } });
  return rows.map(shape);
}

export async function getRole(id: string) {
  const row = await prisma.role.findUnique({ where: { id }, select: roleShape });
  if (!row) throw new NotFoundError("Role", id);
  return shape(row);
}

/** Checks a permission set for a role an admin manages — never the system role. */
function assertKnownPermissions(keys: string[]) {
  const known = new Set<string>(ALL_PERMISSION_KEYS);
  const unknown = keys.filter((k) => !known.has(k));
  if (unknown.length) throw new ValidationError(`Unknown permission(s): ${unknown.join(", ")}`);
  const devOnly = keys.filter((k) => (DEV_ONLY_KEYS as string[]).includes(k));
  if (devOnly.length) throw new ForbiddenError(`Only the developer role can hold: ${devOnly.join(", ")}`);
}

export type RoleCreate = {
  key: string;
  name: string;
  description?: string | null;
  permissions?: string[];
};

export async function createRole(input: RoleCreate, actorUserId?: string) {
  const keys = [...new Set(input.permissions ?? [])];
  assertKnownPermissions(keys);
  try {
    const role = await prisma.role.create({
      data: {
        key: input.key,
        name: input.name,
        description: input.description ?? null,
        permissions: { create: keys.map((permissionKey) => ({ permissionKey })) },
      },
      select: roleShape,
    });
    await recordAudit({ action: "role_create", actorUserId, targetType: "role", targetId: role.id, detail: { key: input.key, permissions: keys } });
    return shape(role);
  } catch (e) {
    mapPrismaError(e);
  }
}

export type RoleUpdate = { name?: string; description?: string | null };

/** Rename / re-describe a role. `key` and `isSystem` are immutable; permissions
 * change through setRolePermissions, not here. */
export async function updateRole(id: string, patch: RoleUpdate, actorUserId?: string) {
  await getRole(id);
  try {
    const role = await prisma.role.update({ where: { id }, data: patch, select: roleShape });
    await recordAudit({ action: "role_update", actorUserId, targetType: "role", targetId: id, detail: patch });
    return shape(role);
  } catch (e) {
    mapPrismaError(e);
  }
}

export async function deleteRole(id: string, actorUserId?: string) {
  const role = await prisma.role.findUnique({ where: { id }, include: { _count: { select: { users: true } } } });
  if (!role) throw new NotFoundError("Role", id);
  if (role.isSystem) throw new ForbiddenError("The system role cannot be deleted");
  if (role._count.users > 0) throw new ConflictError("This role still has users; reassign them before deleting it");
  await prisma.role.delete({ where: { id } }); // RolePermission rows cascade
  await recordAudit({ action: "role_delete", actorUserId, targetType: "role", targetId: id, detail: { key: role.key } });
}

/** Replace a role's entire permission set. Refused on the system role; guarded
 * against removing the last admin path. */
export async function setRolePermissions(id: string, keys: string[], actorUserId?: string) {
  const role = await prisma.role.findUnique({ where: { id } });
  if (!role) throw new NotFoundError("Role", id);
  if (role.isSystem) throw new ForbiddenError("The system role always holds every permission and cannot be edited");
  const next = [...new Set(keys)];
  assertKnownPermissions(next);
  const result = await withLockoutGuard(async (tx) => {
    await tx.rolePermission.deleteMany({ where: { roleId: id } });
    await tx.rolePermission.createMany({ data: next.map((permissionKey) => ({ roleId: id, permissionKey })) });
    return tx.role.findUniqueOrThrow({ where: { id }, select: roleShape });
  });
  await recordAudit({ action: "role_permissions_update", actorUserId, targetType: "role", targetId: id, detail: { permissions: next } });
  return shape(result);
}
