import { AREAS, tabLevel } from "../../domain/tabAccess";

/** A role as `GET /api/roles` sends it. */
export type ServerRole = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  /** Only for this kind of account (the built-in teacher and student roles); null fits anyone. */
  forKind: "STAFF" | "TEACHER" | "STUDENT" | null;
  userCount: number;
  permissions: string[];
};

/** The roles that can be given to a staff or teacher account. */
export function rolesFor(roles: ServerRole[], isTeacher: boolean): ServerRole[] {
  const kind = isTeacher ? "TEACHER" : "STAFF";
  return roles.filter((r) => r.forKind === null || r.forKind === kind);
}

/**
 * Why a role cannot be changed here, or null if it can. The developer role
 * always holds everything; a student's sign-in never holds a staff power.
 */
export function lockedBecause(role: ServerRole): string | null {
  if (role.isSystem) return "Always opens everything. It cannot be changed, so the college can never lock itself out.";
  if (role.key === "student") return "Students sign in to their own page only. This role opens no office tab.";
  return null;
}

/**
 * "Strictly below me", the server's rule (backend `services/access.ts`, `isBelow`), so
 * the screen offers only what the server will take. A role or an account is below
 * someone when everything it opens they open too, and it opens less. A teacher's own
 * pages (leave, material) do not count as power. The developer is above everyone.
 */
export type Holder = { isSystem: boolean; keys: readonly string[] };
const SELF_SERVICE = new Set(["leave.request", "material.manage"]);
const powerOf = (keys: readonly string[]) => new Set(keys.filter((k) => !SELF_SERVICE.has(k)));

export function isBelow(lower: Holder, upper: Holder): boolean {
  if (upper.isSystem) return true;
  if (lower.isSystem) return false;
  const low = powerOf(lower.keys);
  const up = powerOf(upper.keys);
  return low.size < up.size && [...low].every((k) => up.has(k));
}

/** The person at the screen, from their role in the list (or their own keys when it is not there). */
export function holderOf(me: { roleKey?: string | null; keys: readonly string[] }, roles: ServerRole[] | null): Holder {
  const mine = roles?.find((r) => r.key === me.roleKey);
  return { isSystem: Boolean(mine?.isSystem), keys: me.keys };
}

export const roleHolder = (r: Pick<ServerRole, "isSystem" | "permissions">): Holder => ({ isSystem: r.isSystem, keys: r.permissions });

/** Why a role cannot be changed by this person, or null. */
export function aboveMe(role: ServerRole, me: Holder): string | null {
  if (isBelow(roleHolder(role), me)) return null;
  return "This role opens as much as yours or more, so only someone above it can change it.";
}

/** Why these tabs cannot be saved on a role by this person, or null when they can. */
export function whyNotGiven(keys: readonly string[], me: Holder): string | null {
  if (me.isSystem) return null;
  const mine = powerOf(me.keys);
  if ([...powerOf(keys)].some((k) => !mine.has(k))) return "This opens something your own role does not. You can only give what you hold.";
  if (!isBelow({ isSystem: false, keys }, me)) return "A role you set must stay below yours: leave out at least one thing your role opens.";
  return null;
}

/** The server's key for a new role, made from its name: "Exam office" → "exam-office". */
export function keyFromName(name: string, taken: string[]): string {
  let base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (!/^[a-z]/.test(base)) base = `role-${base}`.replace(/-+$/, "");
  base = base.slice(0, 44).replace(/-+$/, "");
  let key = base;
  for (let n = 2; taken.includes(key); n++) key = `${base}-${n}`;
  return key;
}

/** One line under a role's name: how many rows of tabs it opens, and in how many it may change things. */
export function summary(keys: string[], isSystem = false): string {
  if (isSystem) return "Everything";
  let open = 0;
  let edit = 0;
  for (const area of AREAS) {
    for (const tab of area.tabs) {
      const level = tabLevel(area, tab, keys);
      if (level !== "none") open++;
      if (level === "edit") edit++;
    }
  }
  if (!open) return "No office tabs";
  const tabs = `${open} ${open === 1 ? "tab" : "tabs"}`;
  return edit ? `${tabs} · changes ${edit}` : `${tabs} · view only`;
}

/** Same set of keys, in any order? Saves are skipped when nothing changed. */
export function sameKeys(a: string[], b: string[]): boolean {
  const set = new Set(a);
  return a.length === b.length && b.every((k) => set.has(k));
}
