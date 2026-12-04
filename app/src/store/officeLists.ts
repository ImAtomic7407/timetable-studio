import type { User } from "../domain/types";

/**
 * Whether this sign-in may read the office lists (accounts, setup, timetables).
 * A student reads only the student pages. Someone who must still choose their own
 * password is refused every list by the server, so asking would only fill the log
 * with refusals and leave the screens empty; the lists load once the password is chosen.
 */
export function mayLoadOfficeLists(user: Pick<User, "roleKey" | "mustChangePassword"> | null | undefined): boolean {
  return !!user && user.roleKey !== "student" && !user.mustChangePassword;
}

/**
 * A list that got no answer while this device keeps the person's copy (the phone app) is not a problem to show: the person's own screens come from the copy, and the list
 * loads again once the college answers. Any real refusal is still shown.
 */
export function loadFailQuiet(err: unknown, keepsCopy: boolean): boolean {
  return keepsCopy && err instanceof Error && err.name === "BackendUnreachableError";
}
