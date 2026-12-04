/**
 * The only file that speaks both languages for accounts. The read direction is
 * already written for sign-in, so it is reused here rather than duplicated.
 */
import type { Role, User } from "../../../domain/types";
import { toAppUser, type BackendSafeUser } from "../auth/authMap";

export type BackendRole = { id: string; key: string; name: string };

export { toAppUser };
export type { BackendSafeUser };

export type BackendUserCreate = {
  username: string;
  name: string;
  roleId: string;
  teacherId?: string | null;
  password?: string;
};

export type BackendUserUpdate = {
  name?: string;
  roleId?: string;
  isActive?: boolean;
  teacherId?: string | null;
};

/** The app names roles by key; the backend addresses them by id. */
export function roleIdFor(role: Role | string, roles: BackendRole[]): string {
  const match = roles.find((r) => r.key === role);
  if (!match) {
    throw new Error(`The backend has no “${role}” role — create it there first`);
  }
  return match.id;
}

export function toCreateBody(input: Omit<User, "id">, roles: BackendRole[]): BackendUserCreate {
  return {
    username: input.username,
    name: input.name,
    roleId: roleIdFor(input.roleKey ?? input.role, roles),
    teacherId: input.teacherId ?? null,
    // TODO(wiring): the app hands over a client-side hash, which the backend cannot
    // accept. New accounts get the backend's own default (`<username>123`).
  };
}

export function toUpdateBody(patch: Partial<User>, roles: BackendRole[]): BackendUserUpdate {
  const body: BackendUserUpdate = {};
  if (patch.name !== undefined) body.name = patch.name;
  // The server's own role wins: a role made in the role builder has no built-in twin.
  const role = patch.roleKey ?? patch.role;
  if (role !== undefined) body.roleId = roleIdFor(role, roles);
  if (patch.active !== undefined) body.isActive = patch.active;
  if (patch.teacherId !== undefined) body.teacherId = patch.teacherId ?? null;
  // TODO(wiring): username, email, theme and mustChangePassword are not editable
  // on the backend account; password changes go through the reset endpoint.
  return body;
}
