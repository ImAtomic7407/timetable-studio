import { prisma } from "../db/client.js";
import { cached } from "../cache/index.js";
import { recordAudit } from "./audit.js";
import { holderOfUser } from "./access.js";
import { ConflictError, NotFoundError, ValidationError } from "./errors.js";

/**
 * The wording studio. Someone with `ui.text` rewrites or hides one line of screen
 * text, on one page or every page of an app; every screen swaps the words as plain
 * text (never markup), so nothing here can change what a button does.
 *
 * Read by everyone, signed in or not (the sign-in page has words too): the reply
 * holds only the words, never who changed them.
 */

export const UI_APPS = ["office", "teacher", "student", "signin"] as const;
export type UiApp = (typeof UI_APPS)[number];
/** Longest line, either side. */
export const MAX_CHARS = 300;
/** Changes kept in all; past this the studio refuses more (the reply goes to every screen). */
export const MAX_CHANGES = 2000;
const PLACE = /^(\*|[a-z0-9][a-z0-9_-]{0,59})$/;
// Control characters and line breaks: a screen line is one plain line.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

export type UiTextOut = { id: string; app: UiApp; place: string; original: string; text: string | null; hidden: boolean; version: number };
export type UiTextIn = { app: string; place: string; original: string; text: string | null; hidden: boolean; version?: number };

type Row = { id: string; app: string; place: string; original: string; text: string | null; hidden: boolean; version: number };
const out = (r: Row): UiTextOut => ({ id: r.id, app: r.app as UiApp, place: r.place, original: r.original, text: r.text, hidden: r.hidden, version: r.version });
const select = { id: true, app: true, place: true, original: true, text: true, hidden: true, version: true } as const;

/**
 * Who may change the words: someone holding `ui.text`, or someone who holds it
 * viewing the teacher's or a student's app as another person (the session is then
 * the other person's, so the real person's own role is checked). A student's own
 * sign-in never holds it: the student role takes no staff permission.
 */
export async function mayEditWords(permissions: ReadonlySet<string>, actorUserId: string | null): Promise<boolean> {
  if (permissions.has("ui.text")) return true;
  if (!actorUserId) return false;
  const holder = await holderOfUser(actorUserId);
  return holder.isSystem || holder.keys.has("ui.text");
}

/** Every change, for every screen. */
export async function list(): Promise<{ changes: UiTextOut[] }> {
  return cached("uiText:all", async () => ({
    changes: (await prisma.uiText.findMany({ select, orderBy: [{ app: "asc" }, { place: "asc" }, { original: "asc" }] })).map(out),
  }));
}

function line(raw: string, what: string): string {
  const s = raw.trim();
  if (CONTROL.test(s)) throw new ValidationError(`${what} must be one plain line`);
  if (s.length > MAX_CHARS) throw new ValidationError(`${what} can be at most ${MAX_CHARS} characters`);
  return s;
}

function clean(input: UiTextIn) {
  if (!(UI_APPS as readonly string[]).includes(input.app)) throw new ValidationError("Choose the office, teacher, student or sign-in app");
  if (!PLACE.test(input.place)) throw new ValidationError("The page is not one the screens know");
  const original = line(input.original, "The words on the screen");
  if (!original) throw new ValidationError("Pick a line of text first");
  const text = input.text === null ? null : line(input.text, "The new words");
  const hidden = input.hidden;
  if (!hidden && (text === null || text === "")) throw new ValidationError("Write the new words, or hide the line");
  if (!hidden && text === original) throw new ValidationError("The new words are the same as the old");
  return { app: input.app, place: input.place, original, text: text === "" ? null : text, hidden };
}

/** Rewrite or hide a line. A line already changed needs the version last seen, so two people never overwrite each other unseen. */
export async function save(actorUserId: string, input: UiTextIn): Promise<UiTextOut> {
  const c = clean(input);
  return prisma.$transaction(async (tx) => {
    const before = await tx.uiText.findUnique({ where: { app_place_original: { app: c.app, place: c.place, original: c.original } }, select });
    let after: Row;
    if (before) {
      if (input.version !== before.version) throw new ConflictError("Someone changed this line meanwhile: look again");
      after = await tx.uiText.update({ where: { id: before.id }, data: { text: c.text, hidden: c.hidden, updatedBy: actorUserId, version: { increment: 1 } }, select });
    } else {
      if ((await tx.uiText.count()) >= MAX_CHANGES) throw new ValidationError(`At most ${MAX_CHANGES} lines can be changed: put some back first`);
      after = await tx.uiText.create({ data: { ...c, updatedBy: actorUserId }, select });
    }
    await recordAudit({
      action: "ui_text_changed", actorUserId, targetType: "uiText", targetId: after.id,
      detail: { app: c.app, place: c.place, original: c.original, before: before ? { text: before.text, hidden: before.hidden } : null, after: { text: after.text, hidden: after.hidden } },
    });
    return out(after);
  });
}

/** Put a line back as built. */
export async function remove(actorUserId: string, id: string): Promise<{ removed: true }> {
  const before = await prisma.uiText.findUnique({ where: { id }, select });
  if (!before) throw new NotFoundError("Text change", id);
  await prisma.uiText.delete({ where: { id } });
  await recordAudit({
    action: "ui_text_removed", actorUserId, targetType: "uiText", targetId: id,
    detail: { app: before.app, place: before.place, original: before.original, before: { text: before.text, hidden: before.hidden } },
  });
  return { removed: true };
}
