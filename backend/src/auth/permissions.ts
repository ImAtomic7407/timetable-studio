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
  { key: "material.manage", description: "Upload study material for your own classes, choose who sees it, rename, replace and delete it", category: "Daily running" },
  { key: "face.enrol", description: "Register teachers' faces for attendance (with the teacher present), remove them, see who is registered and the accuracy check", category: "Daily running" },
  { key: "face.manage", description: "Add and remove face attendance computers, and set how sure a face match must be", category: "Daily running" },
  { key: "signin.face", description: "Sign in with your face on a computer you have registered (switch it on for each role that should have it)", category: "Your own account" },
  { key: "attendance.records", description: "See every attendance record, teachers' arrivals and every class register, and export them to Excel or print", category: "Daily running" },
  { key: "homework.post", description: "Set homework and post class notices for your own classes, change and remove your own", category: "Daily running" },
  { key: "doubts.answer", description: "Answer the doubts students send you, mark them answered and pause a student (only your own students)", category: "Daily running" },
  { key: "notices.manage", description: "Post notices to the whole college, a stream or a class, and remove any notice", category: "Daily running" },
  { key: "material.view", description: "See all study material teachers have shared: who uploaded what, for which classes, and the history of changes and deletions", category: "Daily running" },
  // ---- Students -----------------------------------------------------------
  { key: "students.read", description: "See the students and which stream, year and class each is in", category: "Students" },
  { key: "students.manage", description: "Add students, move them between classes, and record that they left", category: "Students" },
  { key: "students.contacts", description: "See and search students' phone numbers, email, parents' numbers, blood group and address", category: "Students" },
  { key: "students.accounts", description: "Give students sign-in cards, reset their passwords and view the system as them", category: "Students" },
  { key: "students.settings", description: "Add, change, order and archive student fields and clubs", category: "Students" },
  { key: "students.memberships", description: "Confirm, decline and end students' club memberships", category: "Students" },
  // ---- Library ------------------------------------------------------------
  { key: "library.desk", description: "Run the library desk: scan students in and out, cancel a visit in progress, correct a day's total", category: "Library" },
  { key: "library.hours", description: "Give library hours to a student, or take some back with a reason", category: "Library" },
  // ---- Administration -----------------------------------------------------
  { key: "users.manage", description: "Create, edit, deactivate users and reset passwords", category: "Administration" },
  { key: "roles.manage", description: "Create, edit and delete roles and assign their permissions", category: "Administration" },
  { key: "audit.read", description: "View the security audit log", category: "Administration" },
  { key: "impersonate", description: "Sign in as another user to see the system as they do", category: "Administration" },
  { key: "logs.read", description: "Watch the live system log (developer only)", category: "Administration" },
  { key: "notifications.manage", description: "Choose which notifications the college sends: switch any kind on or off for everyone", category: "Administration" },
  { key: "ui.text", description: "Rewrite or hide the words on any screen of the office, teacher and student apps", category: "Administration" },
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
 * Keys that only ever act on the holder's own things (their own leave and
 * messages, their own classes' material). They give no power over anyone else,
 * so they do not count when deciding whether one role is below another, and
 * someone who lacks them may still give them (a registrar makes teacher accounts).
 */
export const SELF_SERVICE_KEYS: PermissionKey[] = ["leave.request", "material.manage", "homework.post", "doubts.answer"];

/**
 * The role every student account is in. It is locked: it cannot be deleted,
 * given to a staff account, or given any staff permission (see services/roles.ts),
 * because one grant on it would reach thousands of logins at once.
 */
export const STUDENT_ROLE_KEY = "student";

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
  /** Only for accounts of this kind; left out means any. */
  forKind?: "STAFF" | "TEACHER" | "STUDENT";
  permissions: PermissionKey[];
};

const REGISTRAR_BASE: PermissionKey[] = ["setup.read", "timetable.read", "attendance.mark", "leave.approve", "face.enrol", "signin.face", "material.view", "students.read", "students.contacts", "students.accounts", "students.memberships"];

/**
 * Given to the registrar in October 2026 (owner's decision): edit students,
 * make accounts and roles below itself, read the audit log, make and work on
 * drafts. Never `rules.manage`, `timetable.publish`, `students.settings` or
 * `logs.read`. An existing database gets these once (`SEED_GRANTS`), so a later
 * choice to take one away is kept.
 */
export const REGISTRAR_2026_10: PermissionKey[] = ["students.manage", "users.manage", "roles.manage", "audit.read", "timetable.manage", "grid.edit"];
/** Given to the registrar with the attendance records page (October 2026). */
export const REGISTRAR_RECORDS: PermissionKey[] = ["attendance.records"];

/** The notice board and homework (October 2026): teachers post for their classes, the registrar for the college. */
export const TEACHER_HOMEWORK: PermissionKey[] = ["homework.post"];
export const REGISTRAR_NOTICES: PermissionKey[] = ["notices.manage"];
/** Students' doubts (November 2026): teachers answer their own students. */
export const TEACHER_DOUBTS: PermissionKey[] = ["doubts.answer"];

/** One-time grants to an existing role, each applied once and recorded in the audit log under its id. */
export const SEED_GRANTS: { id: string; roleKey: string; permissions: PermissionKey[] }[] = [
  { id: "registrar-2026-10", roleKey: "registrar", permissions: REGISTRAR_2026_10 },
  { id: "registrar-records-2026-10", roleKey: "registrar", permissions: REGISTRAR_RECORDS },
  { id: "teacher-homework-2026-10", roleKey: "teacher", permissions: TEACHER_HOMEWORK },
  { id: "registrar-notices-2026-10", roleKey: "registrar", permissions: REGISTRAR_NOTICES },
  { id: "teacher-doubts-2026-11", roleKey: "teacher", permissions: TEACHER_DOUBTS },
];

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
    description: "The client. Sees all setup, makes and works on drafts it may edit, never the rules; runs students, attendance and the accounts below it.",
    isSystem: false,
    permissions: [...REGISTRAR_BASE, ...REGISTRAR_2026_10, ...REGISTRAR_RECORDS, ...REGISTRAR_NOTICES],
  },
  {
    key: "teacher",
    name: "Teacher",
    description: "A teaching account. Asks for leave; no management or setup access.",
    isSystem: false,
    forKind: "TEACHER",
    permissions: ["leave.request", "material.manage", "signin.face", ...TEACHER_HOMEWORK, ...TEACHER_DOUBTS],
  },
  {
    key: "librarian",
    name: "Librarian",
    description: "Runs the library desk and gives library hours. Sees students, never their contacts.",
    isSystem: false,
    forKind: "STAFF",
    permissions: ["students.read", "library.desk", "library.hours"],
  },
  {
    key: STUDENT_ROLE_KEY,
    name: "Student",
    description: "A student's own sign-in. Holds no staff permission, ever.",
    isSystem: false,
    forKind: "STUDENT",
    permissions: [],
  },
];
