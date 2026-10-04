import { PERMISSIONS, type Permission, type Role, type User } from "../../../domain/types";

export type BackendSafeUser = {
  id: string;
  username: string;
  name: string;
  isActive: boolean;
  teacherId: string | null;
  teacherCode?: string | null;
  lastLoginAt: string | Date | null;
  createdAt: string | Date;
  role: { id: string; key: string; name: string };
};

export type BackendLoginResult = {
  token: string;
  user: BackendSafeUser;
  permissions: string[];
};

export function toAppUser(safeUser: BackendSafeUser): User {
  let role: Role = "teacher";
  if (
    safeUser.role.key === "dev" ||
    safeUser.role.key === "registrar" ||
    safeUser.role.key === "teacher"
  ) {
    role = safeUser.role.key as Role;
  } else {
    // TODO(wiring): the backend supports arbitrary roles; the app's Role union does not yet. Widening it is a later slice.
    role = "teacher";
  }

  return {
    id: safeUser.id,
    username: safeUser.username,
    name: safeUser.name,
    email: "", // TODO(wiring): email not stored on backend user account
    role,
    passwordHash: "", // TODO(wiring): password hash is not exposed to frontend
    mustChangePassword: false, // TODO(wiring): mustChangePassword flag is not present on backend user
    teacherId: safeUser.teacherId,
    teacherCode: safeUser.teacherCode ?? null,
    lastLoginAt: safeUser.lastLoginAt ? new Date(safeUser.lastLoginAt).toISOString() : null,
    active: safeUser.isActive,
    theme: "light", // TODO(wiring): theme preference is local state, not stored on backend user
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
