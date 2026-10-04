/**
 * The permission CATALOG — layer 1 of access-as-data (mirrors ConstraintRule).
 *
 * Every key here is a capability the HTTP layer checks with
 * requirePermission(<key>). Adding a capability is a real code change: you add
 * a row here AND a requirePermission() call on the route it guards. Roles then
 * point at these keys (RolePermission), and the dev decides which role holds
 * which — that part is data, edited at runtime, not here.
 *
 * `category` only groups the catalog for the management UI. This module is
 * imported by the seed (to upsert the catalog) and by the seed's default-role
 * definitions, so the two can never drift apart.
 */

export type PermissionDef = {
  key: string;
  description: string;
  category: string;
};

export const PERMISSIONS = [
  // ---- Setup domain -------------------------------------------------------
  { key: "setup.read", description: "View all setup data (streams, sections, rooms, subjects, teachers)", category: "Setup" },
  { key: "streams.write", description: "Create, edit and delete streams", category: "Setup" },
  { key: "sections.write", description: "Create, edit and delete sections", category: "Setup" },
  { key: "rooms.write", description: "Create, edit and delete rooms", category: "Setup" },
  { key: "subjects.write", description: "Create, edit and delete subjects", category: "Setup" },
  { key: "teachers.write", description: "Create, edit and delete teachers and their specializations/availability", category: "Setup" },
  // ---- Timetable ----------------------------------------------------------
  // The timetable itself still lives in the app, but the permission catalog is
  // the whole system's, not just this API's — a role means the same thing on
  // both sides only if one list defines it.
  { key: "grid.edit", description: "Place, move and clear classes in the timetable grid", category: "Timetable" },
  { key: "grid.lock", description: "Lock and unlock individual slots", category: "Timetable" },
  { key: "timetable.read", description: "View every timetable, including drafts", category: "Timetable" },
  { key: "timetable.manage", description: "Create, rename, duplicate, finalize and reopen timetables", category: "Timetable" },
  { key: "timetable.publish", description: "Publish a finalized timetable to everyone", category: "Timetable" },
  { key: "rules.manage", description: "Change the constraint rules a timetable is checked against", category: "Timetable" },
  // ---- Daily running ------------------------------------------------------
  { key: "attendance.mark", description: "Open teacher attendance, scan cards, mark and correct arrivals, set the on-time and half-day times", category: "Daily running" },
  { key: "leave.approve", description: "See all leave, add leave for any teacher, approve or decline requests", category: "Daily running" },
  { key: "leave.request", description: "Ask for leave for yourself and cancel your own requests", category: "Daily running" },
  // ---- Administration -----------------------------------------------------
  { key: "users.manage", description: "Create, edit, deactivate users and reset passwords", category: "Administration" },
  { key: "roles.manage", description: "Create, edit and delete roles and assign their permissions", category: "Administration" },
  { key: "audit.read", description: "View the security audit log", category: "Administration" },
  { key: "impersonate", description: "Sign in as another user to see the system as they do", category: "Administration" },
  { key: "logs.read", description: "Watch the live system log (developer only)", category: "Administration" },
] as const satisfies readonly PermissionDef[];

export type PermissionKey = (typeof PERMISSIONS)[number]["key"];

export const ALL_PERMISSION_KEYS: PermissionKey[] = PERMISSIONS.map((p) => p.key);

/**
 * The permissions that, if no role held them, would lock every administrator
 * out of access management for good. The service layer refuses any edit that
 * would leave zero enabled users able to exercise these — belt to the
 * isSystem-role braces.
 */
export const LOCKOUT_GUARD_KEYS: PermissionKey[] = ["users.manage", "roles.manage"];

/**
 * Held by the system (developer) role and nobody else, ever. The system log
 * shows every request of every user — who did what, with what data — so no
 * role an admin creates or edits may be given it.
 */
export const DEV_ONLY_KEYS: PermissionKey[] = ["logs.read"];

/**
 * Seeded default roles. dev/registrar/teacher are a convenient starting point,
 * NOT a fixed set — the dev may rename, delete (except the system role) or add
 * roles at runtime. Only `dev` is `isSystem`: it can never be deleted and never
 * be stripped of the lockout-guard permissions, so there is always a way in.
 */
export type RoleSeed = {
  key: string;
  name: string;
  description: string;
  isSystem: boolean;
  permissions: PermissionKey[];
};

export const DEFAULT_ROLES: RoleSeed[] = [
  {
    key: "dev",
    name: "Developer",
    description: "Owns the system. Every capability.",
    isSystem: true,
    permissions: [...ALL_PERMISSION_KEYS],
  },
  {
    key: "registrar",
    name: "Registrar",
    description: "The client. Sees all setup data, changes none of it; runs teacher attendance.",
    isSystem: false,
    permissions: ["setup.read", "timetable.read", "attendance.mark", "leave.approve"],
  },
  {
    key: "teacher",
    name: "Teacher",
    description: "A teaching account. Asks for leave; no management or setup access.",
    isSystem: false,
    permissions: ["leave.request"],
  },
];
