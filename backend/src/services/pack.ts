import { createHash } from "node:crypto";
import { cached } from "../cache/index.js";
import { prisma } from "../db/client.js";
import { localDate, classesOn, publishedTimetable } from "./attendance.js";
import * as board from "./classBoard.js";
import * as roster from "./classAttendance.js";
import * as doubts from "./doubts.js";
import * as leave from "./leave.js";
import * as materials from "./materials.js";
import * as messages from "./messages.js";
import * as portal from "./studentPortal.js";
import * as fieldRequests from "./fieldRequests.js";
import { whoAmI } from "./studentWho.js";
import { ForbiddenError, NotFoundError, ValidationError } from "./errors.js";
import { thumbFor } from "./thumbs.js";
import { teacherOfUser } from "./leave.js";

/**
 * The data pack: what one person's phone keeps so the app has something to show
 * when the server cannot be reached (docs/superpowers/specs/2026-11-20-offline-app-design.md, §7).
 *
 * Every part is exactly what a screen reads today, built from the same service
 * calls and cut for the signed-in person only: a student's parts hold their own
 * class and nothing of anyone else's contact details; a teacher's parts hold only
 * their own classes. The person comes from the session, never from the request.
 * Reading a part never changes anything (no thread is marked read).
 */

export type PackKind = "student" | "teacher";
export const STUDENT_PARTS = ["home", "timetable", "attendance", "homework", "notices", "material", "doubts", "requests", "card"] as const;
export const TEACHER_PARTS = ["today", "timetable", "registers", "classes", "messages", "doubts", "board", "material", "leave", "covers"] as const;
export const partsOf = (kind: PackKind): readonly string[] => (kind === "student" ? STUDENT_PARTS : TEACHER_PARTS);

/** The most thumbnails one call may ask for. */
export const MAX_PHOTO_IDS = 20;
const DOUBT_MESSAGES = 50;
const DOUBT_THREADS = 30;
const MESSAGES_KEPT = 100;
const REGISTER_DAYS = 14;
const COVER_DAYS = 14;

/** First 16 hex characters of the SHA-256 of the content's JSON. */
export const packVersion = (body: unknown): string => createHash("sha256").update(JSON.stringify(body) ?? "null").digest("hex").slice(0, 16);

/** The version a phone is told: it belongs to the viewer, so one person's tag never matches another's. */
export const versionFor = (userId: string, body: unknown): string => packVersion({ u: userId, b: body });

const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** The last messages of each thread, read without marking anything read. */
async function lastMessages(threadIds: string[]) {
  const out: Record<string, { id: string; fromStudent: boolean; text: string; at: string }[]> = {};
  for (const id of threadIds.slice(0, DOUBT_THREADS)) {
    const rows = await prisma.doubtMessage.findMany({ where: { threadId: id }, orderBy: { createdAt: "desc" }, take: DOUBT_MESSAGES, select: { id: true, fromStudent: true, body: true, createdAt: true } });
    out[id] = rows.reverse().map((m) => ({ id: m.id, fromStudent: m.fromStudent, text: m.body, at: m.createdAt.toISOString() }));
  }
  return out;
}

// ---- Student parts -------------------------------------------------------------------

const studentHome = (userId: string) => cached(`pack:${userId}:src-home`, () => portal.home(userId));

async function studentPart(userId: string, part: string): Promise<unknown> {
  switch (part) {
    case "home": return studentHome(userId); // GET /api/student/home
    case "timetable": { const h = await studentHome(userId); return { grid: h.grid, week: h.week }; } // home.grid + home.week
    case "attendance": // home.attendance + GET /api/student/attendance (first page)
      return { summary: (await studentHome(userId)).attendance, registers: (await portal.attendance(userId)).rows };
    case "homework": return (await studentHome(userId)).homework; // home.homework
    case "notices": return (await studentHome(userId)).notices; // home.notices
    case "material": return (await studentHome(userId)).material; // home.material
    case "doubts": { // GET /api/student/doubts, with the last messages of each thread
      const list = await doubts.studentList(userId, false);
      return { ...list, messages: await lastMessages(list.threads.map((t) => t.id)) };
    }
    case "requests": return { requests: await fieldRequests.openFor(await whoAmI(userId)) }; // GET /api/student/requests
    case "card": return portal.myCard(userId, false); // GET /api/student/card
  }
  throw new NotFoundError("Pack part", part);
}

// ---- Teacher parts -------------------------------------------------------------------

async function teacherTimetable(userId: string) {
  const tt = await publishedTimetable();
  const me = await teacherOfUser(userId, tt);
  if (!tt || !me) throw new ForbiddenError("Only a teacher with classes on the timetable has a pack");
  const week = tt.config.grid.days.map((day) => ({
    day,
    periods: (classesOn(tt, day).get(me.id) ?? []).map((c) => ({ period: c.period, start: c.start, end: c.end, classId: c.sectionId, className: c.sectionName, subjectName: c.subjectName, roomName: c.roomName })),
  }));
  return { grid: { periods: tt.config.grid.periods, lunchAfter: tt.config.grid.lunchAfter }, week };
}

async function teacherPart(userId: string, part: string, now: Date): Promise<unknown> {
  switch (part) {
    case "today": return roster.myMeetings(userId, 14, now); // GET /api/class-attendance/mine
    case "timetable": return teacherTimetable(userId);
    case "registers": { // GET /api/class-attendance/sheets, the last 14 days
      const today = localDate(now);
      const from = addDays(today, 1 - REGISTER_DAYS);
      const r = await roster.mySheets(userId, { limit: 100 }, now);
      return { items: r.items.filter((i) => i.date >= from && i.date <= today), classes: r.classes };
    }
    case "classes": return roster.myClassRosters(userId, now);
    case "messages": return (await messages.myThread(userId)).slice(-MESSAGES_KEPT); // GET /api/messages/mine
    case "doubts": { // GET /api/doubts, with the last messages of each thread
      const list = await doubts.teacherList(userId, false, now);
      const ids = [...list.new.map((t) => t.id), ...list.classes.flatMap((c) => c.threads.map((t) => t.id))];
      return { ...list, messages: await lastMessages(ids) };
    }
    case "board": return { classes: await board.myClasses(userId, now), mine: await board.mine(userId, now) }; // GET /api/class-board/classes + /mine
    case "material": return { classes: await materials.myClasses(userId), mine: await materials.listMine(userId) }; // GET /api/materials/classes + /mine
    case "leave": return leave.myLeave(userId, now); // GET /api/leave/mine
    case "covers": { // GET /api/messages/mine/covers?dates=…, today and the next 13 days
      const today = localDate(now);
      const days = await Promise.all(Array.from({ length: COVER_DAYS }, (_, i) => messages.myCovers(userId, addDays(today, i), now)));
      return days.flat();
    }
  }
  throw new NotFoundError("Pack part", part);
}

/** One part of the person's pack. */
export async function packPart(userId: string, kind: PackKind, part: string, now = new Date()): Promise<unknown> {
  if (!partsOf(kind).includes(part)) throw new NotFoundError("Pack part", part);
  // A teacher's parts follow the clock (today, covers, the last 14 days): the date is in the key so a new day never serves yesterday's.
  const day = kind === "teacher" ? `:${localDate(now)}` : "";
  return cached(`pack:${userId}:${part}${day}`, () => (kind === "student" ? studentPart(userId, part) : teacherPart(userId, part, now)), { ttlMs: 60_000 });
}

/** The index: each part's version and the server's clock. */
export async function packIndex(userId: string, kind: PackKind, now = new Date()) {
  const parts: Record<string, string> = {};
  for (const part of partsOf(kind)) parts[part] = versionFor(userId, await packPart(userId, kind, part, now));
  return { kind, parts, serverTime: now.toISOString() };
}

// ---- Photos --------------------------------------------------------------------------

/** Small photos of students on this teacher's class lists (the same list as the `classes` part). Others are left out without a word. */
export async function packPhotos(userId: string, ids: string[], now = new Date()) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) throw new ValidationError("Say which students: ?ids=a,b");
  if (unique.length > MAX_PHOTO_IDS) throw new ValidationError(`Ask for ${MAX_PHOTO_IDS} photos at most in one call`);
  const mine = new Set((await packPart(userId, "teacher", "classes", now) as roster.RosterClass[]).flatMap((c) => c.students.map((s) => s.id)));
  const photos: { id: string; v: string; jpeg: string }[] = [];
  for (const id of unique) {
    if (!mine.has(id)) continue;
    const t = await thumbFor(id);
    if (t) photos.push({ id, v: t.v, jpeg: t.jpeg.toString("base64") });
  }
  return { photos };
}
