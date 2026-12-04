import { parseCellKey } from "@core";
import { prisma } from "../db/client.js";
import { recordAudit } from "./audit.js";
import { ForbiddenError, NotFoundError, ValidationError } from "./errors.js";
import { publishedTimetable } from "./attendance.js";
import { teacherOfUser } from "./leave.js";
import { publishedClassNames } from "./classCatalog.js";
import { cut, notifyLater, studentUsers } from "./notifyMany.js";
import type { NewNotification } from "./notifications.js";
import { type FileOut, type FileRef, filesById, linkFiles, openStored, releaseFiles, toFileOut } from "./uploads.js";

/**
 * Study material. A teacher sends files (services/uploads.ts), then puts up to
 * ten of them, each with a caption, on one piece of material with a name, a
 * note and the classes they teach that may see it. They can rename it, change
 * who sees it, reorder, add or take off files, or delete it later. A teacher
 * only ever sees and changes their own material; students read it by class.
 *
 * A file taken off (or whose material is deleted) is kept 30 days, then the
 * sweep lets it go. A class can only be picked if the teacher has a period with
 * it in the published timetable. History lines hold file names, never captions.
 */

export { MAX_FILE_BYTES, ALLOWED_EXTENSIONS } from "@core";
const MAX_TITLE = 120;
const MAX_NOTE = 300;

export type TeachingClass = { id: string; name: string; year: number; stream: string; subjects: string[] };

export type MaterialOut = {
  id: string;
  title: string;
  note: string;
  classIds: string[];
  /** Each class's name, also for a class the teacher no longer teaches (the id when no timetable has it). */
  classNameOf: Record<string, string>;
  files: FileOut[];
  createdAt: string;
  updatedAt: string;
};

// ---- Who teaches what ----------------------------------------------------------

/** The classes this account teaches in the published timetable, with the subjects. */
export async function myClasses(userId: string): Promise<TeachingClass[]> {
  const tt = await publishedTimetable();
  const me = await teacherOfUser(userId, tt);
  if (!tt || !me) throw new ForbiddenError("Only a teacher with classes in the published timetable can share material");
  const subjectsBy = new Map<string, Set<string>>();
  for (const [key, cell] of Object.entries(tt.cells)) {
    if (cell?.teacherId !== me.id || !cell.subjectId) continue;
    const { sectionId } = parseCellKey(key);
    const name = tt.config.subjects.find((s) => s.id === cell.subjectId)?.name ?? cell.subjectId;
    (subjectsBy.get(sectionId) ?? subjectsBy.set(sectionId, new Set()).get(sectionId)!).add(name);
  }
  return [...subjectsBy]
    .map(([id, subjects]) => {
      const s = tt.config.sections.find((x) => x.id === id);
      const stream = tt.config.streams.find((x) => x.id === s?.program || x.name === s?.program)?.name ?? s?.program ?? "";
      return { id, name: s?.name ?? id, year: s?.year ?? 0, stream, subjects: [...subjects].sort() };
    })
    .sort((a, b) => a.stream.localeCompare(b.stream) || a.year - b.year || a.name.localeCompare(b.name));
}

/** The classes' names as the published timetable calls them, so a history line still reads well after a timetable is replaced. */
async function classNamesOf(ids: string[]): Promise<string[]> {
  const nameOf = await classNamer();
  return ids.map(nameOf);
}
async function classNamer(): Promise<(id: string) => string> {
  const tt = await publishedTimetable();
  return (id) => tt?.config.sections.find((x) => x.id === id)?.name ?? id;
}

// ---- Checking what was sent ------------------------------------------------------

function cleanTitle(raw: string | undefined, fallbackFile: string) {
  const t = (raw ?? "").trim() || fallbackFile.replace(/\.[^.]+$/, "");
  if (t.length > MAX_TITLE) throw new ValidationError(`The title is too long (${MAX_TITLE} letters at most)`);
  return t;
}

function cleanNote(raw: string | undefined) {
  const n = (raw ?? "").trim();
  if (n.length > MAX_NOTE) throw new ValidationError(`The note is too long (${MAX_NOTE} letters at most)`);
  return n;
}

/** Every class must be one this teacher teaches, except those already chosen before. */
async function checkClasses(userId: string, ids: string[], alreadyChosen: string[] = []) {
  const unique = [...new Set(ids)];
  if (!unique.length) throw new ValidationError("Choose at least one class");
  const allowed = new Set((await myClasses(userId)).map((c) => c.id));
  for (const id of unique) {
    if (!allowed.has(id) && !alreadyChosen.includes(id)) throw new ValidationError("You can only share with a class you teach");
  }
  return unique;
}

// ---- Reading --------------------------------------------------------------------

const withFiles = {
  audience: true,
  files: { include: { file: true }, orderBy: { position: "asc" } },
} as const;

type Full = NonNullable<Awaited<ReturnType<typeof findOwn>>>;
const toOut = (m: Full, nameOf: (id: string) => string): MaterialOut => ({
  id: m.id,
  title: m.title,
  note: m.note,
  classIds: m.audience.map((a) => a.sectionId).sort(),
  classNameOf: Object.fromEntries(m.audience.map((a) => [a.sectionId, nameOf(a.sectionId)])),
  files: m.files.map((f) => toFileOut(f.file, f.caption)),
  createdAt: m.createdAt.toISOString(),
  updatedAt: m.updatedAt.toISOString(),
});

const findOwn = (userId: string, id: string) =>
  prisma.material.findFirst({ where: { id, ownerUserId: userId }, include: withFiles });

async function own(userId: string, id: string) {
  const m = await findOwn(userId, id);
  if (!m) throw new NotFoundError("Material", id);
  return m;
}

const namesOf = (m: Full) => m.files.map((f) => f.file.fileName);

export async function listMine(userId: string): Promise<MaterialOut[]> {
  const rows = await prisma.material.findMany({
    where: { ownerUserId: userId },
    include: withFiles,
    orderBy: { updatedAt: "desc" },
  });
  const nameOf = await classNamer();
  return rows.map((m) => toOut(m, nameOf));
}

// ---- Writing --------------------------------------------------------------------

export type NewMaterial = { title?: string; note?: string; classIds: string[]; files: FileRef[] };

/** Puts the sender's waiting files on a new piece of material. A refusal takes none of them. */
export async function create(userId: string, input: NewMaterial): Promise<MaterialOut> {
  if (!Array.isArray(input.files) || !input.files.length) throw new ValidationError("Add at least one file");
  const note = cleanNote(input.note);
  const classIds = await checkClasses(userId, input.classIds ?? []);
  const id = await prisma.$transaction(async (tx) => {
    const linked = await linkFiles(tx, userId, input.files, []);
    const first = (await filesById([linked[0].fileId], tx)).get(linked[0].fileId)!;
    const row = await tx.material.create({
      data: {
        ownerUserId: userId, title: cleanTitle(input.title, first.fileName), note,
        audience: { create: classIds.map((sectionId) => ({ sectionId })) },
        files: { create: linked },
      },
      select: { id: true },
    });
    return row.id;
  });
  const out = await own(userId, id);
  await recordAudit({
    actorUserId: userId, action: "material.create", targetType: "Material", targetId: id,
    detail: { title: out.title, fileNames: namesOf(out), fileCount: out.files.length, classIds, classNames: await classNamesOf(classIds) },
  });
  notifyLater(() => studentsOfClasses(classIds), () => materialLine(userId, classIds, out.title));
  return toOut(out, await classNamer());
}

/** Current students of these timetable classes. */
async function studentsOfClasses(classIds: string[]): Promise<string[]> {
  const wanted = new Set(classIds);
  const sectionIds = [...await publishedClassNames()].filter(([, c]) => wanted.has(c.classId)).map(([id]) => id);
  return studentUsers({ sectionIds });
}

/** "New study material in <subject>" when the teacher teaches those classes one subject; else it names the teacher. */
async function materialLine(userId: string, classIds: string[], title: string): Promise<NewNotification> {
  const wanted = new Set(classIds);
  const subjects = new Set((await myClasses(userId)).filter((c) => wanted.has(c.id)).flatMap((c) => c.subjects));
  const from = subjects.size === 1
    ? `in ${[...subjects][0]}`
    : `from ${(await teacherOfUser(userId, await publishedTimetable()))?.name ?? "your teacher"}`;
  return { kind: "material.shared", title: `New study material ${from}`, body: cut(title) };
}

export type MaterialChange = { title?: string; note?: string; classIds?: string[]; files?: FileRef[] };

/**
 * Rename it, change the note or who can see it, or change its files (the list
 * sent is the whole new list, in order). Two changes at once run one after the
 * other: the first statement locks the material's row.
 */
export async function update(userId: string, id: string, change: MaterialChange): Promise<MaterialOut> {
  const m = await own(userId, id);
  const data: { title?: string; note?: string } = {};
  if (change.title !== undefined) {
    if (!change.title.trim()) throw new ValidationError("The title cannot be empty");
    data.title = cleanTitle(change.title, "");
  }
  if (change.note !== undefined) data.note = cleanNote(change.note);
  const classIds = change.classIds ? await checkClasses(userId, change.classIds, m.audience.map((a) => a.sectionId)) : null;
  if (change.files !== undefined && Array.isArray(change.files) && !change.files.length) throw new ValidationError("Keep at least one file");
  await prisma.$transaction(async (tx) => {
    await tx.material.update({ where: { id }, data: { ...data, updatedAt: new Date() } });
    if (classIds) {
      await tx.materialAudience.deleteMany({ where: { materialId: id } });
      await tx.materialAudience.createMany({ data: classIds.map((sectionId) => ({ materialId: id, sectionId })) });
    }
    if (change.files !== undefined) {
      const current = await tx.materialFile.findMany({ where: { materialId: id }, select: { fileId: true } });
      const linked = await linkFiles(tx, userId, change.files, current);
      await tx.materialFile.deleteMany({ where: { materialId: id } });
      await tx.materialFile.createMany({ data: linked.map((l) => ({ ...l, materialId: id })) });
    }
  });
  const out = await own(userId, id);
  await recordAudit({
    actorUserId: userId, action: "material.update", targetType: "Material", targetId: id,
    detail: {
      title: out.title, fileNames: namesOf(out), fileCount: out.files.length,
      ...(classIds ? { classIds, classNames: await classNamesOf(classIds) } : {}),
    },
  });
  return toOut(out, await classNamer());
}

/** Deletes it; its files are kept 30 days (history undo), then let go. */
export async function remove(userId: string, id: string): Promise<void> {
  const m = await own(userId, id);
  const classIds = m.audience.map((a) => a.sectionId);
  const classNames = await classNamesOf(classIds);
  await prisma.$transaction(async (tx) => {
    const files = await tx.materialFile.findMany({ where: { materialId: id }, select: { fileId: true } });
    await tx.material.delete({ where: { id } });
    await releaseFiles(tx, files.map((f) => f.fileId));
  });
  await recordAudit({
    actorUserId: userId, action: "material.delete", targetType: "Material", targetId: id,
    detail: { title: m.title, fileNames: namesOf(m), fileCount: m.files.length, classIds, classNames },
  });
}

type OpenOpts = { preview?: boolean };

/** The file on this material (`fileId`, or the first when none is named); any other is "not found". */
function pick(files: { fileId: string }[], fileId: string | undefined, materialId: string) {
  const chosen = fileId === undefined ? files[0] : files.find((f) => f.fileId === fileId);
  if (!chosen) throw new NotFoundError("Material", materialId);
  return chosen.fileId;
}

/** A file on one of your own materials, ready to send. */
export async function openFile(userId: string, id: string, fileId?: string, opts: OpenOpts = {}) {
  const m = await prisma.material.findFirst({ where: { id, ownerUserId: userId }, select: { files: { select: { fileId: true }, orderBy: { position: "asc" } } } });
  if (!m) throw new NotFoundError("Material", id);
  return openStored(pick(m.files, fileId, id), opts);
}

/** A file on material shared with this timetable class, for its students; any other is "not found". */
export async function openSharedFile(id: string, classId: string, fileId?: string, opts: OpenOpts = {}) {
  const m = await prisma.material.findFirst({
    where: { id, audience: { some: { sectionId: classId } } },
    select: { files: { select: { fileId: true }, orderBy: { position: "asc" } } },
  });
  if (!m) throw new NotFoundError("Material", id);
  return openStored(pick(m.files, fileId, id), { ...opts, missing: "This file is missing. Ask your teacher to add it again" });
}

// ---- What the developer and the registrar see -----------------------------------------

export type MaterialOverviewRow = MaterialOut & { ownerName: string; classNames: string[]; cursor: string };

/** Every piece of material right now: who put it there and which classes can see it. One page at a time. */
export async function overview(query: { limit?: number; before?: string } = {}): Promise<MaterialOverviewRow[]> {
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
  // The place to continue from is the last row's own time and id, not "the row after this one",
  // so a file deleted or renamed while someone scrolls cannot skip or repeat rows.
  const [at, afterId] = query.before?.split("|") ?? [];
  const when = at ? new Date(at) : null;
  const rows = await prisma.material.findMany({
    where: when && afterId && !Number.isNaN(when.getTime())
      ? { OR: [{ updatedAt: { lt: when } }, { updatedAt: when, id: { lt: afterId } }] }
      : {},
    include: { ...withFiles, owner: { select: { name: true } } },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: limit,
  });
  const nameOf = await classNamer();
  return rows.map((m) => ({
    ...toOut(m, nameOf), ownerName: m.owner.name, classNames: m.audience.map((a) => nameOf(a.sectionId)).sort(),
    cursor: `${m.updatedAt.toISOString()}|${m.id}`,
  }));
}
