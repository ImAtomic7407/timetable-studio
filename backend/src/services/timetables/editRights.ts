import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "../../db/client.js";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors.js";
import { holderOfUser, type Holder } from "../access.js";
import { recordAudit } from "../audit.js";

/**
 * Who may change a timetable (docs/design-registrar-and-history.md §3). The
 * edit permissions (`grid.edit`, `timetable.manage`) say what kind of change;
 * this says on which timetable. OPEN: anyone holding the permission. LISTED:
 * the developer and the accounts on its editor list. Only the developer sets
 * either. Reading stays open to `timetable.read`.
 */
type Db = Prisma.TransactionClient | PrismaClient;

/** `canChoose`: this person may set who changes it (the developer only). */
export type EditAccessOut = { canEdit: boolean; canChoose: boolean; editAccess: "OPEN" | "LISTED"; editors: { id: string; name: string }[] };

export async function mayEdit(db: Db, tt: { id: string; editAccess: "OPEN" | "LISTED" }, actorId: string, holder?: Holder): Promise<boolean> {
  const who = holder ?? await holderOfUser(actorId, db as Prisma.TransactionClient);
  if (who.isSystem || tt.editAccess === "OPEN") return true;
  return !!await db.timetableEditor.findUnique({ where: { timetableId_userId: { timetableId: tt.id, userId: actorId } }, select: { userId: true } });
}

const NOT_LISTED = "Only the people the developer listed may change this draft. You can look at it and its settings";

/** Refuses a write to a timetable the actor is not allowed to change. No actor (scripts) passes. */
export async function assertCanEdit(db: Db, id: string, actorId?: string): Promise<void> {
  if (!actorId) return;
  const tt = await db.timetable.findUnique({ where: { id }, select: { id: true, editAccess: true } });
  if (!tt) throw new NotFoundError("Timetable", id);
  await assertMayEdit(db, tt, actorId);
}

/** The same, for a row already read. */
export async function assertMayEdit(db: Db, tt: { id: string; editAccess: "OPEN" | "LISTED" }, actorId: string): Promise<void> {
  if (!await mayEdit(db, tt, actorId)) throw new ForbiddenError(NOT_LISTED);
}

/** `access` for each timetable in a reply, read in two queries whatever the count. */
export async function accessFor(db: Db, rows: { id: string; editAccess: "OPEN" | "LISTED" }[], actorId: string): Promise<Map<string, EditAccessOut>> {
  const holder = await holderOfUser(actorId, db as Prisma.TransactionClient);
  const ids = rows.map((r) => r.id);
  const editors = ids.length
    ? await db.timetableEditor.findMany({ where: { timetableId: { in: ids } }, select: { timetableId: true, user: { select: { id: true, name: true } } }, orderBy: { addedAt: "asc" } })
    : [];
  const byTt = new Map<string, { id: string; name: string }[]>();
  for (const e of editors) byTt.set(e.timetableId, [...byTt.get(e.timetableId) ?? [], e.user]);
  return new Map(rows.map((r) => {
    const list = byTt.get(r.id) ?? [];
    const canEdit = holder.isSystem || r.editAccess === "OPEN" || list.some((u) => u.id === actorId);
    return [r.id, { canEdit, canChoose: holder.isSystem, editAccess: r.editAccess, editors: list }];
  }));
}

/** Developer only: set who may change a timetable. The list holds staff accounts that are switched on. */
export async function setEditAccess(id: string, input: { editAccess: "OPEN" | "LISTED"; editorIds: string[] }, actorId: string, db: PrismaClient = defaultPrisma) {
  const holder = await holderOfUser(actorId);
  if (!holder.isSystem) throw new ForbiddenError("Only the developer chooses who may change a draft");
  const tt = await db.timetable.findUnique({ where: { id }, select: { id: true, name: true } });
  if (!tt) throw new NotFoundError("Timetable", id);
  const ids = [...new Set(input.editorIds)];
  if (ids.length > 200) throw new ValidationError("List at most 200 people");
  const found = ids.length
    ? await db.user.findMany({ where: { id: { in: ids }, isActive: true, kind: { not: "STUDENT" } }, select: { id: true } })
    : [];
  if (found.length !== ids.length) throw new ValidationError("Pick staff or teacher accounts that are switched on");
  await db.$transaction([
    db.timetable.update({ where: { id }, data: { editAccess: input.editAccess } }),
    db.timetableEditor.deleteMany({ where: { timetableId: id, userId: { notIn: ids } } }),
    db.timetableEditor.createMany({ data: ids.map((userId) => ({ timetableId: id, userId, addedById: actorId })), skipDuplicates: true }),
  ]);
  await recordAudit({ action: "timetable.access", actorUserId: actorId, targetType: "timetable", targetId: id, detail: { editAccess: input.editAccess, editors: ids.length } });
  return (await accessFor(db, [{ id, editAccess: input.editAccess }], actorId)).get(id)!;
}
