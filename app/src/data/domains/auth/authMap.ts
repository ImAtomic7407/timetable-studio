import { PERMISSIONS, type Permission, type Role, type User } from "../../../domain/types";
import { isThemePref } from "../../../store/theme";

export type BackendSafeUser = {
  id: string;
  username: string;
  name: string;
  isActive: boolean;
  teacherId: string | null;
  teacherCode?: string | null;
  mustChangePassword?: boolean;
  /** "light", "dark" or "auto"; missing on an older server. */
  theme?: string;
  lastLoginAt: string | Date | null;
  createdAt: string | Date;
  role: { id: string; key: string; name: string };
};

export type BackendLoginResult = {
  token: string;
  user: BackendSafeUser;
  permissions: string[];
  /** Signs the marks this phone keeps while away (only when the phone sent its device id). */
  markKey?: string;
};

/**
 * The built-in role closest to a server role. A role made in the role builder
 * gets its tabs from its permissions, so this only picks the sidebar's wording:
 * teacher if a teacher is behind the account, office otherwise.
 */
export function builtInRole(key: string, isTeacher: boolean): Role {
  if (key === "dev" || key === "registrar" || key === "teacher") return key;
  return isTeacher ? "teacher" : "registrar";
}

export function toAppUser(safeUser: BackendSafeUser): User {
  const role = builtInRole(safeUser.role.key, Boolean(safeUser.teacherId));

  return {
    id: safeUser.id,
    username: safeUser.username,
    name: safeUser.name,
    email: "", // TODO(wiring): email not stored on backend user account
    role,
    roleKey: safeUser.role.key,
    roleName: safeUser.role.name,
    passwordHash: "", // TODO(wiring): password hash is not exposed to frontend
    mustChangePassword: Boolean(safeUser.mustChangePassword),
    teacherId: safeUser.teacherId,
    teacherCode: safeUser.teacherCode ?? null,
    lastLoginAt: safeUser.lastLoginAt ? new Date(safeUser.lastLoginAt).toISOString() : null,
    active: safeUser.isActive,
    theme: isThemePref(safeUser.theme) ? safeUser.theme : "auto",
  };
}

/**
 * The backend names permissions after the tables it owns; the app names them
 * after the things a person does. This table is the whole translation — the two
 * vocabularies never meet anywhere else.
 *
 * Keys the app has no concept of (`setup.read`, `roles.manage`) are dropped:
 * what a role can *see* is decided by `ROLE_ROUTES`, not by this list.
 */
const PERMISSION_MAP: Record<string, Permission[]> = {
  "teachers.write": ["people.manage"],
  "subjects.write": ["curriculum.manage"],
  "streams.write": ["curriculum.manage"],
  "sections.write": ["curriculum.manage"],
  "rooms.write": ["resources.manage"],
  "users.manage": ["users.manage"],
  "audit.read": ["audit.view"],
  "logs.read": ["logs.view"],
  "impersonate": ["impersonate"],
  "grid.edit": ["grid.edit"],
  "grid.lock": ["grid.lock"],
  "timetable.manage": ["timetable.manage"],
  "timetable.publish": ["timetable.publish"],
  "rules.manage": ["rules.manage"],
  "leave.approve": ["leave.approve"],
  "leave.request": ["leave.request"],
  "students.manage": ["students.manage", "students.view"],
  "students.read": ["students.view"],
  "students.accounts": ["students.accounts"],
  "students.contacts": ["students.contacts"],
  "students.settings": ["students.settings"],
  "students.memberships": ["students.memberships"],
  "material.view": ["material.view"],
};

/** What the signed-in person may actually do, as the app understands it. */
export function toAppPermissions(keys: string[]): Permission[] {
  const out = new Set<Permission>();
  for (const key of keys) {
    for (const p of PERMISSION_MAP[key] ?? []) out.add(p);
  }
  // Ordered by the app's own list so two equal sets always look equal.
  return PERMISSIONS.filter((p) => out.has(p));
}
