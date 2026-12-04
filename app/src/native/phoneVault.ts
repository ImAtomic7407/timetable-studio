import { getToken } from "../data/api/apiClient";
import { rollFromStudentCode } from "@core/studentCode";
import { addDoor, createVault, openKey, rewrap, unlock, unlockWithServerKey, updateSession, vaultOwner, openSession, wipePerson, type VaultOwner } from "./vault";
import { saveMarkKey } from "./queue";
import { keepsCopy } from "./platform";

/**
 * When a sign-in on the phone app also builds the person's vault. Only students and
 * teachers get one, only in the phone app, and only for a real sign-in (never "View as").
 * The secret (password or card code) lives here in memory only until the vault is made.
 */

type Who = { id: string; name: string; username: string; role: string; roleKey?: string };

export function vaultKindFor(u: Pick<Who, "role" | "roleKey">): "student" | "teacher" | null {
  if (u.roleKey === "student") return "student";
  if (u.role === "teacher") return "teacher";
  return null;
}

export type Attempt = { method: "password"; username: string } | { method: "card"; code: string };

/** The roll number a scanned card code carries, or null (a misread, any other QR). */
const rollOf = (code: string) => rollFromStudentCode(code);

/** Is the person trying to sign in the one who owns this phone's vault? A card is compared by the roll number inside it. */
function isOwner(owner: VaultOwner, how: Attempt): boolean {
  if (how.method === "password") return owner.doors.includes("password") && owner.username === how.username.trim().toLowerCase();
  if (!owner.usesCard) return false;
  const roll = rollOf(how.code);
  // A staff card carries no name the phone can read: any staff card may try a teacher's card door,
  // and only the right one opens it (a wrong one counts toward the five).
  if (owner.kind === "teacher") return !roll;
  return !!owner.rollNo && !!roll && roll === owner.rollNo;
}

/**
 * Should this sign-in ask the server to check the date of birth whatever it knows of the phone?
 * Yes whenever the vault is missing or belongs to someone else: the phone is about to build one.
 */
export async function birthCheckWanted(how: Attempt): Promise<boolean> {
  if (!keepsCopy()) return false;
  const owner = await vaultOwner();
  if (!owner) return true;
  return !isOwner(owner, how);
}

/** May the phone's own saved sign-in (and the owner's name) be shown for this attempt? Only to the owner. */
export function offerUnlock(owner: VaultOwner | null, how: Attempt): boolean {
  return !!owner && isOwner(owner, how);
}

export type SignInStep =
  | { step: "done" }
  | { step: "birth"; birth: { challenge: string; name: string } }
  | { step: "unlock" }
  | { step: "error"; message: string };

/** "Sign in with a QR code" and "...with your face" are hidden while the date of birth or the saved sign-in is asked: switching would drop the held sign-in, and Back is the way out. */
export const switchLinksShown = (open: { birth: boolean; unlock: boolean }): boolean => !open.birth && !open.unlock;

const SORRY = "Couldn't sign in just now. Try again in a moment.";

/** What the sign-in page shows next, whatever way the person tried. */
export function nextSignInStep(
  res: { ok: boolean; birth?: { challenge: string; name: string }; unreachable?: boolean; error?: string },
  owner: VaultOwner | null,
  how: Attempt,
): SignInStep {
  if (res.ok) return { step: "done" };
  if (res.birth) return { step: "birth", birth: res.birth };
  if (res.unreachable) return offerUnlock(owner, how) ? { step: "unlock" } : { step: "error", message: SORRY };
  return { step: "error", message: res.error || (how.method === "card" ? "That code was not recognised" : "Could not sign in") };
}

/** A teacher who typed their password needs nothing more: the saved sign-in opens with it at once. A student still gives the date; a card shows the step. */
export const unlockAtOnce = (owner: { kind: "student" | "teacher" } | null, method: "password" | "card"): boolean =>
  !!owner && owner.kind === "teacher" && method === "password";

type Waiting = { secret: string; usesCard: boolean; who: Who; kind: "student" | "teacher"; user: unknown; markKey?: string };
let waiting: Waiting | null = null;

/**
 * The vault already belongs to this person, who has just signed in online: open it (still-open window,
 * the college's key for this device, or the secret just used, none of which counts as a wrong try) and
 * add the door for the way they used, so password and card both work with no college and nothing kept is lost.
 */
async function reopenForOwner(p: { secret: string; usesCard: boolean; birthDate: string | null; kind: "student" | "teacher"; markKey?: string }): Promise<boolean> {
  const method = p.usesCard ? "card" : "password";
  const open = !!(await openKey())
    || (!!p.markKey && (await unlockWithServerKey(p.markKey)))
    || ((p.kind === "teacher" || !!p.birthDate) && (await unlock(p.secret, p.birthDate, undefined, method, { count: false })) === "ok");
  if (!open) return false;
  await addDoor(method, p.secret, undefined, { ...(p.birthDate ? { birthDate: p.birthDate } : {}), rollNo: p.usesCard && p.kind === "student" ? rollOf(p.secret) : null });
  if (p.markKey) await addDoor("server", p.markKey);
  return true;
}

/**
 * After a good sign-in: build the vault from the secret just used and the date just given.
 * A student with no date on file gives none here; the vault is then finished when the
 * must-answer screen takes their date (`finishWithDate`). Same person with a vault already: it is
 * reopened and given a door for this way in, never rebuilt unless it cannot be opened.
 */
export async function rememberOnPhone(p: {
  who: Who; secret: string; usesCard: boolean; birthDate: string | null; user: unknown;
  /** For tests: whether this app keeps a copy (default `keepsCopy()`). */
  keeps?: boolean;
  /** From the sign-in reply: opens the vault's server door; for a teacher it also signs the marks made on this device. */
  markKey?: string;
}): Promise<"made" | "waiting" | "skipped"> {
  waiting = null;
  if (!(p.keeps ?? keepsCopy())) return "skipped";
  const kind = vaultKindFor(p.who);
  const token = getToken();
  if (!kind || !token) return "skipped";
  const owner = await vaultOwner();
  if (owner && owner.userId === p.who.id) {
    if (await reopenForOwner({ ...p, kind })) {
      await updateSession(token, p.user);
      if (kind === "teacher" && p.markKey) await saveMarkKey(p.markKey);
      return "skipped";
    }
    // A student's vault needs their date to be built again; without one the old copy stays as it is.
    if (kind === "student" && !p.birthDate) return "skipped";
  }
  if (kind === "student" && !p.birthDate) {
    waiting = { secret: p.secret, usesCard: p.usesCard, who: p.who, kind, user: p.user, markKey: p.markKey };
    return "waiting";
  }
  await createVault({ userId: p.who.id, username: p.who.username, name: p.who.name, kind, secret: p.secret, birthDate: kind === "student" ? p.birthDate : null, token, user: p.user, usesCard: p.usesCard, rollNo: p.usesCard && kind === "student" ? rollOf(p.secret) : null, serverKey: p.markKey });
  if (kind === "teacher" && p.markKey) await saveMarkKey(p.markKey);
  return "made";
}

/** The student has just given their date of birth on the must-answer screen. */
export async function finishWithDate(date: string): Promise<void> {
  const w = waiting;
  waiting = null;
  const token = getToken();
  if (!w || !token) return;
  await createVault({ userId: w.who.id, username: w.who.username, name: w.who.name, kind: w.kind, secret: w.secret, birthDate: date, token, user: w.user, usesCard: w.usesCard, rollNo: w.usesCard ? rollOf(w.secret) : null, serverKey: w.markKey });
}

/**
 * A password change in Settings: wrap the vault again so the new password opens it (the saved data stays).
 * If the phone's window has closed, the old password reopens it first (a teacher has no date to give);
 * if that cannot be done, the vault is cleared and the next sign-in builds it again from the new password.
 */
export async function passwordChanged(newPassword: string, currentPassword?: string): Promise<void> {
  if (!keepsCopy()) return;
  const owner = await vaultOwner();
  if (!owner || !owner.doors.includes("password")) return;
  try {
    try {
      await rewrap(newPassword);
    } catch {
      if (currentPassword === undefined || owner.kind !== "teacher" || (await unlock(currentPassword, null, undefined, "password")) !== "ok") throw new Error("closed");
      await rewrap(newPassword);
    }
  } catch {
    await wipePerson().catch(() => {});
  }
}

/** Sign in from the vault on this phone (the server cannot be reached). Returns the person's session or why not. */
export async function unlockFromVault(secret: string, birthDate: string | null, method?: "password" | "card"): Promise<{ ok: true; token: string; user: unknown } | { ok: false; reason: "wrong" | "wiped" }> {
  const r = await unlock(secret, birthDate, undefined, method);
  if (r !== "ok") return { ok: false, reason: r };
  const s = await openSession();
  if (!s) return { ok: false, reason: "wrong" };
  return { ok: true, token: s.token, user: s.user };
}
