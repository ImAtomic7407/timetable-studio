import { NoticeTarget, type Prisma } from "@prisma/client";
import { prisma } from "../db/client.js";
import { recordAudit } from "./audit.js";
import { cut, notifyLater, studentUsers } from "./notifyMany.js";
import { localDate, checkDate } from "./attendance.js";
import { publishedClassNames } from "./classCatalog.js";
import { addDays } from "./classDay.js";
import { NotFoundError, ServiceError, ValidationError } from "./errors.js";

/**
 * The notice board. The office posts to the whole college, to streams or to
 * classes; a teacher posts to classes they teach (classBoard.ts). A student
 * sees what is meant for everyone, their stream or their class, until the
 * notice's last day. Classes are kept as catalogue sections, so a notice keeps
 * its class when a new timetable is published.
 */

export const MAX_TITLE = 140;
export const MAX_BODY = 4000;
/** A student sees at most this many notices; a notice with no last day is shown for this many days. */
export const SHOWN = 50;
const OPEN_ENDED_DAYS = 90;

// ---- How often one account may post ------------------------------------------------

const PER_HOUR = 60;
const posted = new Map<string, number[]>();

export class TooManyPostsError extends ServiceError {
  constructor() {
    super("You have posted a lot in the last hour. Wait a little and try again.", 429, "too_many_posts");
  }
}

/** Notices and homework together: at most 60 an hour per account. */
export function checkPostLimit(userId: string, now = Date.now()) {
  const since = now - 3600_000;
  const recent = (posted.get(userId) ?? []).filter((t) => t > since);
  if (recent.length >= PER_HOUR) throw new TooManyPostsError();
  recent.push(now);
  posted.set(userId, recent);
  // Keep the map small: forget accounts that have not posted for an hour.
  if (posted.size > 500) for (const [k, v] of posted) if (!v.some((t) => t > since)) posted.delete(k);
}

/** Tests only. */
export function resetPostLimits() {
  posted.clear();
}

// ---- Checking what was sent ------------------------------------------------------------

export type NoticeText = { title: string; body: string; until: string | null };

export function cleanNoticeText(input: { title?: string; body?: string; until?: string | null }, today: string): NoticeText {
  const title = (input.title ?? "").trim();
  const body = (input.body ?? "").trim();
  if (!title) throw new ValidationError("The notice needs a heading");
  if (title.length > MAX_TITLE) throw new ValidationError(`The heading is too long (${MAX_TITLE} letters at most)`);
  if (body.length > MAX_BODY) throw new ValidationError(`The notice is too long (${MAX_BODY} letters at most)`);
  const until = input.until ? input.until : null;
  if (until) {
    checkDate(until);
    if (until < today) throw new ValidationError("The last day to show it cannot be in the past");
    if (until > addDays(today, 366)) throw new ValidationError("The last day to show it can be at most a year away");
  }
  return { title, body, until };
}

/** The text after a change; a last day left as it was is not checked again (it may have passed). */
export function changedText(row: NoticeText, input: { title?: string; body?: string; until?: string | null }, today: string): NoticeText {
  const keepUntil = input.until === undefined;
  const text = cleanNoticeText({ title: input.title ?? row.title, body: input.body ?? row.body, until: keepUntil ? null : input.until }, today);
  return keepUntil ? { ...text, until: row.until } : text;
}

// ---- What goes out ------------------------------------------------------------------------

export type NoticeTargetOut = { kind: "stream" | "class" | "student" | "teacher"; id: string; name: string };

export type NoticeOut = {
  id: string;
  title: string;
  body: string;
  until: string | null;
  everyone: boolean;
  byTeacher: boolean;
  authorName: string;
  to: NoticeTargetOut[];
  createdAt: string;
  updatedAt: string;
};

const withAudience = { audience: true } satisfies Prisma.AnnouncementInclude;
type Row = Prisma.AnnouncementGetPayload<{ include: typeof withAudience }>;

/**
 * Names for streams and classes, from the catalogue and the published timetable;
 * with `rows`, also the students ("Asha Kumari (26BCA001)") and teachers they went to.
 */
export async function targetNames(rows: Row[] = []): Promise<Map<string, string>> {
  const idsOf = (kind: NoticeTarget) => [...new Set(rows.flatMap((r) => r.audience.filter((a) => a.kind === kind).map((a) => a.targetId)))];
  const studentIds = idsOf(NoticeTarget.STUDENT);
  const teacherIds = idsOf(NoticeTarget.TEACHER);
  const [streams, classes, students, teachers] = await Promise.all([
    prisma.stream.findMany({ select: { id: true, name: true } }),
    publishedClassNames(),
    studentIds.length ? prisma.student.findMany({ where: { id: { in: studentIds } }, select: { id: true, name: true, rollNo: true } }) : [],
    teacherIds.length ? prisma.user.findMany({ where: { id: { in: teacherIds } }, select: { id: true, name: true } }) : [],
  ]);
  const names = new Map(streams.map((s) => [s.id, s.name]));
  for (const [id, c] of classes) names.set(id, c.className);
  for (const s of students) names.set(s.id, `${s.name} (${s.rollNo})`);
  for (const t of teachers) names.set(t.id, t.name);
  return names;
}

const KIND_OUT = { STREAM: "stream", CLASS: "class", STUDENT: "student", TEACHER: "teacher" } as const satisfies Record<NoticeTarget, NoticeTargetOut["kind"]>;
const GONE: Record<NoticeTargetOut["kind"], string> = {
  stream: "A stream no longer on the list", class: "A class no longer on the timetable",
  student: "A student no longer on the list", teacher: "A teacher no longer on the list",
};

export function toNoticeOut(n: Row, names: Map<string, string>): NoticeOut {
  return {
    id: n.id,
    title: n.title,
    body: n.body,
    until: n.until,
    everyone: n.everyone,
    byTeacher: n.byTeacher,
    authorName: n.authorName,
    to: n.audience
      .map((a) => {
        const kind = KIND_OUT[a.kind];
        return { kind, id: a.targetId, name: names.get(a.targetId) ?? GONE[kind] };
      })
      .sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name)),
    createdAt: n.createdAt.toISOString(),
    updatedAt: n.updatedAt.toISOString(),
  };
}

const describeTo = (n: NoticeOut) => (n.everyone ? "Everyone" : n.to.map((t) => t.name).join(", "));

export async function authorNameOf(userId: string): Promise<string> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
  return u?.name ?? "College office";
}

// ---- Saving (shared by the office and teachers) -----------------------------------------------

/** Who a notice is for: every student (`everyone`) or any mix of streams, classes and students; and, either way, any teachers (sign-in ids). */
export type Audience = { everyone: boolean; streams: string[]; classes: string[]; students?: string[]; teachers?: string[] };

export type NoticeSave = NoticeText & Audience & { byTeacher: boolean };

export async function createNotice(userId: string, n: NoticeSave): Promise<NoticeOut> {
  checkPostLimit(userId);
  const row = await prisma.announcement.create({
    data: {
      title: n.title, body: n.body, until: n.until, everyone: n.everyone, byTeacher: n.byTeacher,
      authorUserId: userId, authorName: await authorNameOf(userId),
      audience: { create: audienceRows(n) },
    },
    include: withAudience,
  });
  const out = toNoticeOut(row, await targetNames([row]));
  await recordAudit({ actorUserId: userId, action: "notice.create", targetType: "Announcement", targetId: row.id, detail: { title: out.title, to: describeTo(out), byTeacher: out.byTeacher } });
  // The heading only: the notice's words stay on the board.
  const line = { kind: "notice.posted", title: `Notice: ${cut(out.title)}` } as const;
  notifyLater(() => studentUsers({ everyone: n.everyone, sectionIds: n.classes, streamIds: n.streams, studentIds: n.students }), line);
  // Teachers have no board: theirs opens the notice itself.
  if (n.teachers?.length) notifyLater(n.teachers, { ...line, link: "notice", subjectId: row.id });
  return out;
}

function audienceRows(n: Audience) {
  const teacherRows = (n.teachers ?? []).map((targetId) => ({ kind: NoticeTarget.TEACHER, targetId }));
  if (n.everyone) return teacherRows;
  return [
    ...n.streams.map((targetId) => ({ kind: NoticeTarget.STREAM, targetId })),
    ...n.classes.map((targetId) => ({ kind: NoticeTarget.CLASS, targetId })),
    ...(n.students ?? []).map((targetId) => ({ kind: NoticeTarget.STUDENT, targetId })),
    ...teacherRows,
  ];
}

export async function updateNotice(userId: string, id: string, text: NoticeText, audience: Audience | null): Promise<NoticeOut> {
  const row = await prisma.$transaction(async (tx) => {
    if (audience) {
      await tx.announcementAudience.deleteMany({ where: { announcementId: id } });
      await tx.announcementAudience.createMany({ data: audienceRows(audience).map((a) => ({ ...a, announcementId: id })) });
    }
    return tx.announcement.update({
      where: { id },
      data: { title: text.title, body: text.body, until: text.until, ...(audience ? { everyone: audience.everyone } : {}) },
      include: withAudience,
    });
  });
  const out = toNoticeOut(row, await targetNames([row]));
  await recordAudit({ actorUserId: userId, action: "notice.update", targetType: "Announcement", targetId: id, detail: { title: out.title, to: describeTo(out), byTeacher: out.byTeacher } });
  return out;
}

export async function deleteNotice(userId: string, row: Row): Promise<void> {
  await prisma.announcement.delete({ where: { id: row.id } });
  const out = toNoticeOut(row, await targetNames([row]));
  await recordAudit({ actorUserId: userId, action: "notice.delete", targetType: "Announcement", targetId: row.id, detail: { title: row.title, to: describeTo(out), byTeacher: row.byTeacher } });
}

export const findNotice = (where: Prisma.AnnouncementWhereInput) => prisma.announcement.findFirst({ where, include: withAudience });

// ---- The office (notices.manage) -----------------------------------------------------------------

export type NoticeTargets = {
  streams: { id: string; name: string; code: string }[];
  classes: { id: string; name: string; streamId: string; year: number }[];
};

/** The streams and classes a notice can go to: the catalogue's, named as the published timetable names them. */
export async function targets(): Promise<NoticeTargets> {
  const [streams, sections, names] = await Promise.all([
    prisma.stream.findMany({ select: { id: true, name: true, code: true }, orderBy: { code: "asc" } }),
    prisma.section.findMany({ where: { retiredAt: null }, select: { id: true, streamId: true, yearNumber: true, label: true } }),
    publishedClassNames(),
  ]);
  const classes = sections
    .filter((s) => names.has(s.id))
    .map((s) => ({ id: s.id, name: names.get(s.id)!.className, streamId: s.streamId, year: s.yearNumber, label: s.label }))
    .sort((a, b) => a.streamId.localeCompare(b.streamId) || a.year - b.year || a.label.localeCompare(b.label))
    .map(({ label: _l, ...c }) => c);
  const used = new Set(classes.map((c) => c.streamId));
  return { streams: streams.filter((s) => used.has(s.id)), classes };
}

export type OfficeNoticeInput = {
  title?: string;
  body?: string;
  until?: string | null;
  everyone?: boolean;
  streamIds?: string[];
  classIds?: string[];
  /** Student ids. */
  studentIds?: string[];
  /** Teachers' sign-ins (User ids). */
  teacherIds?: string[];
};

/** Current students among `ids` (the rest are not on the list). */
const currentStudents = async (ids: string[]) =>
  ids.length ? prisma.student.count({ where: { id: { in: ids }, status: "ACTIVE" } }) : 0;
/** Working teachers' sign-ins among `ids`. */
const teacherSignIns = async (ids: string[]) =>
  ids.length ? prisma.teacherAccount.count({ where: { userId: { in: ids }, user: { isActive: true } } }) : 0;

export async function checkAudience(input: OfficeNoticeInput): Promise<Audience> {
  const everyone = input.everyone === true;
  const uniq = (xs?: string[]) => [...new Set(xs ?? [])];
  const streams = uniq(input.streamIds);
  const classes = uniq(input.classIds);
  const students = uniq(input.studentIds);
  const teachers = uniq(input.teacherIds);
  if ((await teacherSignIns(teachers)) !== teachers.length) throw new ValidationError("One of the teachers is not on the list");
  // Every student already covers each stream, class and student; teachers are told as well.
  if (everyone) return { everyone, streams: [], classes: [], students: [], teachers };
  if (!streams.length && !classes.length && !students.length && !teachers.length) {
    throw new ValidationError("Choose who should see it: everyone, a stream, a class, students or teachers");
  }
  const t = await targets();
  const okStreams = new Set(t.streams.map((s) => s.id));
  const okClasses = new Set(t.classes.map((c) => c.id));
  if (streams.some((s) => !okStreams.has(s))) throw new ValidationError("One of the streams is not on the list");
  if (classes.some((c) => !okClasses.has(c))) throw new ValidationError("One of the classes is not on the timetable");
  if ((await currentStudents(students)) !== students.length) throw new ValidationError("One of the students is not on the list");
  return { everyone, streams, classes, students, teachers };
}

export async function officeCreate(userId: string, input: OfficeNoticeInput, now = new Date()): Promise<NoticeOut> {
  const text = cleanNoticeText(input, localDate(now));
  const audience = await checkAudience(input);
  return createNotice(userId, { ...text, ...audience, byTeacher: false });
}

/** The office changes its own kind of notice; a teacher's notice can be removed here but is changed only by its teacher. */
export async function officeUpdate(userId: string, id: string, input: OfficeNoticeInput, now = new Date()): Promise<NoticeOut> {
  const row = await findNotice({ id });
  if (!row) throw new NotFoundError("Notice", id);
  if (row.byTeacher) throw new ValidationError("A teacher's notice can be removed here, but only the teacher can change it");
  const text = changedText(row, input, localDate(now));
  const changesWho = [input.everyone, input.streamIds, input.classIds, input.studentIds, input.teacherIds].some((x) => x !== undefined);
  // A change of who names the whole list again; what was not sent is kept.
  const was = (kind: NoticeTarget) => row.audience.filter((a) => a.kind === kind).map((a) => a.targetId);
  const audience = changesWho
    ? await checkAudience({
        everyone: input.everyone ?? row.everyone,
        streamIds: input.streamIds ?? was(NoticeTarget.STREAM),
        classIds: input.classIds ?? was(NoticeTarget.CLASS),
        studentIds: input.studentIds ?? was(NoticeTarget.STUDENT),
        teacherIds: input.teacherIds ?? was(NoticeTarget.TEACHER),
      })
    : null;
  return updateNotice(userId, id, text, audience);
}

export async function officeRemove(userId: string, id: string): Promise<void> {
  const row = await findNotice({ id });
  if (!row) throw new NotFoundError("Notice", id);
  await deleteNotice(userId, row);
}

export type NoticePage = { notices: (NoticeOut & { cursor: string })[] };

/** Every notice, newest first, one page at a time (`before` = the last row's cursor). */
export async function officeList(query: { limit?: number; before?: string } = {}): Promise<NoticePage> {
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
  const [at, afterId] = query.before?.split("|") ?? [];
  const when = at ? new Date(at) : null;
  const rows = await prisma.announcement.findMany({
    where: when && afterId && !Number.isNaN(when.getTime())
      ? { OR: [{ createdAt: { lt: when } }, { createdAt: when, id: { lt: afterId } }] }
      : {},
    include: withAudience,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit,
  });
  const names = await targetNames(rows);
  return { notices: rows.map((r) => ({ ...toNoticeOut(r, names), cursor: `${r.createdAt.toISOString()}|${r.id}` })) };
}

export type NoticePeople = {
  students: { id: string; name: string; rollNo: string; className: string }[];
  teachers: { id: string; name: string }[];
};

/** Students (by name or roll no.) and teachers (by name) to send a notice to: names only, never contacts. */
export async function people(q: string | undefined): Promise<NoticePeople> {
  const text = (q ?? "").trim().slice(0, 60);
  if (text.length < 2) return { students: [], teachers: [] };
  const like = { contains: text, mode: "insensitive" as const };
  const [students, teachers, classes] = await Promise.all([
    prisma.student.findMany({
      where: { status: "ACTIVE", OR: [{ name: like }, { rollNo: like }] },
      select: { id: true, name: true, rollNo: true, sectionId: true },
      orderBy: [{ name: "asc" }, { rollNo: "asc" }],
      take: 20,
    }),
    prisma.user.findMany({
      where: { isActive: true, name: like, teacherAccount: { isNot: null } },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
      take: 20,
    }),
    publishedClassNames(),
  ]);
  return {
    students: students.map((s) => ({ id: s.id, name: s.name, rollNo: s.rollNo, className: classes.get(s.sectionId)?.className ?? "" })),
    teachers,
  };
}

/** Still on the board today: its last day has not passed, or it has none and is under 90 days old. */
function stillUp(today: string): Prisma.AnnouncementWhereInput {
  const openSince = new Date(`${addDays(today, -OPEN_ENDED_DAYS)}T00:00:00.000Z`);
  return { OR: [{ until: { gte: today } }, { until: null, createdAt: { gte: openSince } }] };
}

// ---- What a student sees ----------------------------------------------------------------------------

/**
 * Notices for one student (their class, their stream, or them by name) that are
 * still up today, newest first. Only classes and streams are shown as who it is
 * for: a student never sees which other people a notice went to.
 */
export async function noticesFor(me: { id: string; sectionId: string; streamId: string }, today: string): Promise<NoticeOut[]> {
  const rows = await prisma.announcement.findMany({
    where: {
      AND: [
        {
          OR: [
            { everyone: true },
            { audience: { some: { OR: [
              { kind: NoticeTarget.CLASS, targetId: me.sectionId },
              { kind: NoticeTarget.STREAM, targetId: me.streamId },
              { kind: NoticeTarget.STUDENT, targetId: me.id },
            ] } } },
          ],
        },
        stillUp(today),
      ],
    },
    include: withAudience,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: SHOWN,
  });
  const names = await targetNames();
  return rows.map((r) => {
    const out = toNoticeOut(r, names);
    return { ...out, to: out.to.filter((t) => t.kind === "stream" || t.kind === "class") };
  });
}

// ---- What a teacher sees ------------------------------------------------------------------------------

/** A notice as its reader sees it: never who else it went to. */
export type NoticeForMe = Pick<NoticeOut, "id" | "title" | "body" | "until" | "authorName" | "createdAt">;

const forMe = { id: true, title: true, body: true, until: true, authorName: true, createdAt: true } satisfies Prisma.AnnouncementSelect;
const sentTo = (userId: string): Prisma.AnnouncementWhereInput => ({ audience: { some: { kind: NoticeTarget.TEACHER, targetId: userId } } });
const readable = (n: Prisma.AnnouncementGetPayload<{ select: typeof forMe }>): NoticeForMe => ({ ...n, createdAt: n.createdAt.toISOString() });

/** A notice sent to this teacher by name; any other is "not found" (not even that it exists). */
export async function noticeForMe(userId: string, id: string): Promise<NoticeForMe> {
  const n = await prisma.announcement.findFirst({ where: { id, ...sentTo(userId) }, select: forMe });
  if (!n) throw new NotFoundError("Notice", id);
  return readable(n);
}

/** The notices sent to this teacher by name that are still up, newest first. */
export async function noticesForMe(userId: string, today: string): Promise<{ notices: NoticeForMe[] }> {
  const rows = await prisma.announcement.findMany({
    where: { AND: [sentTo(userId), stillUp(today)] },
    select: forMe,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: SHOWN,
  });
  return { notices: rows.map(readable) };
}
