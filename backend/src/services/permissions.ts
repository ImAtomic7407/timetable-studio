import { prisma } from "../db/client.js";

/**
 * The permission catalog is read-only at runtime — it is code-owned (seeded
 * from src/auth/permissions.ts), so there is no create/update/delete here. The
 * management UI lists it to build the role editor's checkboxes.
 */
export function listPermissions() {
  return prisma.permission.findMany({ orderBy: [{ category: "asc" }, { key: "asc" }] });
}
