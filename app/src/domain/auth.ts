import { ROLES, type Permission, type PermissionMatrix, type Role } from "./types";

/** SHA-256 hex. One way — a stored hash cannot be turned back into a password. */
export async function hashPassword(plain: string): Promise<string> {
  const bytes = new TextEncoder().encode(plain);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Every account — seeded or reset — lands on `<username>123`. One rule, so nobody
 * has to remember which accounts are special. Stored hashed and never recoverable.
 */
export const defaultPasswordFor = (username: string) => `${username}123`;
export const seedPasswordFor = defaultPasswordFor;

/**
 * Only the dev holds permissions. The registrar and the teacher differ from each
 * other by *what they can see*, not by what they may change — and visibility
 * lives in `shell/nav.ts` (`ROLE_ROUTES`), not in this matrix.
 */
export const DEFAULT_PERMISSIONS: PermissionMatrix = {
  dev: [
    "grid.edit", "grid.lock", "timetable.manage", "timetable.publish",
    "people.manage", "curriculum.manage", "resources.manage", "rules.manage",
    "users.manage", "audit.view", "impersonate", "students.manage", "students.view", "students.accounts", "students.contacts",
    "students.settings", "students.memberships", "material.view",
  ],
  registrar: [],
  teacher: [],
};

export const can = (matrix: PermissionMatrix, role: Role, p: Permission) =>
  (matrix[role] ?? []).includes(p);

export const roleLabel: Record<Role, string> = {
  dev: "Developer",
  registrar: "Registrar",
  teacher: "Teacher",
};

export const roleBlurb: Record<Role, string> = {
  dev: "Builds and publishes the timetables, and owns every setting",
  registrar: "Sees everything that is set up and everything that is live",
  teacher: "Their own week, plus every class timetable",
};

/**
 * Which timetables a role is allowed to look at. A teacher is only ever shown
 * what is live; the registrar sees drafts too, but cannot change any of them.
 */
export const TIMETABLE_SCOPE: Record<Role, "all" | "published"> = {
  dev: "all",
  registrar: "all",
  teacher: "published",
};

export { ROLES };
