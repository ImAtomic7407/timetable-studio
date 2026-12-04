import { prisma } from "../db/client.js";
import { NotFoundError, ForbiddenError, ConflictError, ValidationError, mapPrismaError } from "./errors.js";
import { recordAudit } from "./audit.js";
import { record, snapshot, tracked } from "./history.js";
import { assertKeysBelow, withLockoutGuard } from "./access.js";
import { ALL_PERMISSION_KEYS, DEV_ONLY_KEYS, STUDENT_ROLE_KEY } from "../auth/permissions.js";

const LOCKED = "The student role is fixed: it holds no staff permission and cannot be renamed or deleted";

/**
 * Roles are DYNAMIC (behind `roles.manage`): the dev creates, renames, deletes
 * and re-permissions them. Three invariants keep the system safe:
 *   - the seeded `dev` role is `isSystem` — it cannot be deleted, and its
 *     permission set cannot be edited (it is, by definition, everything);
 *   - no change may leave zero active users able to manage access — enforced by
 *     withLockoutGuard, which rolls the change back if it would;
 *   - a role is made, renamed, deleted or re-permissioned only when it is
 *     strictly below the actor's own role, before and after (`assertKeysBelow`),
 *     so `roles.manage` never grows into more: not by editing one's own role,
 *     not by making a twin of it, not by writing a role above.
 */

const roleShape = {
  id: true, key: true, name: true, description: true, isSystem: true, forKind: true, createdAt: true, updatedAt: true,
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
  await assertKeysBelow(keys, actorUserId, "make that role");
  try {
    const role = await prisma.$transaction(async (tx) => {
      const made = await tx.role.create({
        data: {
          key: input.key,
          name: input.name,
          description: input.description ?? null,
          permissions: { create: keys.map((permissionKey) => ({ permissionKey })) },
        },
        select: roleShape,
      });
      await record(tx, { actorId: actorUserId, area: "roles", action: "role.create", targetId: made.id, count: 1, summary: `Made the role ${made.name}` }, new Map(), { roles: [made.id] });
      return made;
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
  const current = await getRole(id);
  if (current.key === STUDENT_ROLE_KEY) throw new ForbiddenError(LOCKED);
  await assertKeysBelow(current.permissions, actorUserId, "rename roles");
  try {
    const role = await prisma.$transaction((tx) => tracked(tx, { roles: [id] },
      (r: { name: string }) => ({ actorId: actorUserId, area: "roles", action: "role.update", targetId: id, count: 1, summary: r.name === current.name ? `Changed the description of ${r.name}` : `Renamed the role ${current.name} to ${r.name}` }),
      () => tx.role.update({ where: { id }, data: patch, select: roleShape })));
    await recordAudit({ action: "role_update", actorUserId, targetType: "role", targetId: id, detail: patch });
    return shape(role);
  } catch (e) {
    mapPrismaError(e);
  }
}

export async function deleteRole(id: string, actorUserId?: string) {
  const role = await prisma.role.findUnique({ where: { id }, include: { permissions: true, _count: { select: { users: true } } } });
  if (!role) throw new NotFoundError("Role", id);
  if (role.isSystem) throw new ForbiddenError("The system role cannot be deleted");
  if (role.key === STUDENT_ROLE_KEY) throw new ForbiddenError(LOCKED);
  await assertKeysBelow(role.permissions.map((p) => p.permissionKey), actorUserId, "delete roles");
  if (role._count.users > 0) throw new ConflictError("This role still has users; reassign them before deleting it");
  await prisma.$transaction((tx) => tracked(tx, { roles: [id] }, { actorId: actorUserId, area: "roles", action: "role.delete", targetId: id, count: 1, summary: `Deleted the role ${role.name}` },
    () => tx.role.delete({ where: { id } }))); // RolePermission rows cascade
  await recordAudit({ action: "role_delete", actorUserId, targetType: "role", targetId: id, detail: { key: role.key } });
}

/** Replace a role's entire permission set. Refused on the system role; guarded
 * against removing the last admin path. */
export async function setRolePermissions(id: string, keys: string[], actorUserId?: string) {
  const role = await prisma.role.findUnique({ where: { id }, include: { permissions: true } });
  if (!role) throw new NotFoundError("Role", id);
  if (role.isSystem) throw new ForbiddenError("The system role always holds every permission and cannot be edited");
  // A student's sign-in never holds a staff permission, whoever is asking.
  if (role.key === STUDENT_ROLE_KEY && keys.length) throw new ForbiddenError(LOCKED);
  const next = [...new Set(keys)];
  assertKnownPermissions(next);
  // Both what it will hold and what it holds now: taking power away from a role above you is acting on it too.
  await assertKeysBelow(role.permissions.map((p) => p.permissionKey), actorUserId, "change roles");
  await assertKeysBelow(next, actorUserId, "give a role that much");
  const result = await withLockoutGuard(async (tx) => {
    const snap = await snapshot(tx, { roles: [id] });
    await tx.rolePermission.deleteMany({ where: { roleId: id } });
    await tx.rolePermission.createMany({ data: next.map((permissionKey) => ({ roleId: id, permissionKey })) });
    const had = new Set(role.permissions.map((p) => p.permissionKey));
    const gained = next.filter((k) => !had.has(k)).length;
    const lost = [...had].filter((k) => !next.includes(k)).length;
    await record(tx, {
      actorId: actorUserId, area: "roles", action: "role.permissions", targetId: id, count: gained + lost,
      summary: `Changed what ${role.name} can do (${gained} added, ${lost} taken away)`,
    }, snap, { roles: [id] });
    return tx.role.findUniqueOrThrow({ where: { id }, select: roleShape });
  });
  await recordAudit({ action: "role_permissions_update", actorUserId, targetType: "role", targetId: id, detail: { permissions: next } });
  return shape(result);
}
