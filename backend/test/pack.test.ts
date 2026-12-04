import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { removePhoto, setPhoto } from "../src/services/studentPhotos.js";
import { tmpdir } from "node:os";
import path from "node:path";
import request from "supertest";
import sharp from "sharp";
import { resetDomain, prisma } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { college, studentClient, allKeys } from "./studentFixture.js";
import { syncCatalog } from "../src/services/classCatalog.js";
import { packPart, packVersion } from "../src/services/pack.js";
import { cacheStats, clearCache } from "../src/cache/index.js";

const app = createApp();
const dir = mkdtempSync(path.join(tmpdir(), "pack-test-"));
beforeAll(() => { process.env.THUMB_DIR = dir; });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); delete process.env.THUMB_DIR; });
beforeEach(async () => { await resetDomain(); clearCache(); });
afterEach(() => vi.useRealTimers());

const STUDENT_PARTS = ["home", "timetable", "attendance", "homework", "notices", "material", "doubts", "requests", "card"];
const TEACHER_PARTS = ["today", "timetable", "registers", "classes", "messages", "doubts", "board", "material", "leave", "covers"];
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

/** A real picture, bigger than a thumbnail, so the server has something to shrink. */
const picture = () => sharp({ create: { width: 400, height: 300, channels: 3, background: "#4466aa" } }).jpeg().toBuffer();
const givePhoto = async (studentId: string) =>
  prisma.studentPhoto.create({ data: { studentId, bytes: new Uint8Array(await picture()), mime: "image/jpeg" } });

describe("who may ask", () => {
  it("refuses an office account and a visitor on every pack route", async () => {
    const { office } = await college(app);
    for (const url of ["/api/pack", "/api/pack/today", "/api/pack/photos?ids=x"]) {
      expect((await office.get(url)).status).toBe(404);
      expect((await request(app).get(url)).status).toBe(401);
    }
  });

  it("gives nothing to someone viewing as a teacher", async () => {
    const { dev, users } = await college(app);
    const vt = (await dev.post(`/api/auth/impersonate/${users.sara.id}`).expect(200)).body;
    const as = (u: string) => request(app).get(u).set("Authorization", `Bearer ${vt.token}`);
    expect((await as("/api/pack")).status).toBe(403);
    expect((await as("/api/pack/classes")).status).toBe(403);
    expect((await as("/api/pack/photos?ids=x")).status).toBe(403);
  });

  it("gives a student only student parts and a teacher only teacher parts", async () => {
    const { sara, asha } = await college(app);
    const s = await studentClient(app, asha.id);
    expect((await s.get("/api/pack/today")).status).toBe(404);
    expect((await s.get("/api/pack/photos?ids=x")).status).toBe(404);
    expect((await sara.get("/api/pack/home")).status).toBe(404);
    expect((await sara.get("/api/pack/card")).status).toBe(404);
  });
});

describe("a student's pack", () => {
  it("lists the nine parts, each equal to what the screen reads", async () => {
    const { asha } = await college(app);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 8, 21, 10, 0));
    const s = await studentClient(app, asha.id);
    const index = (await s.get("/api/pack")).body;
    expect(index.kind).toBe("student");
    expect(Object.keys(index.parts).sort()).toEqual([...STUDENT_PARTS].sort());
    expect(typeof index.serverTime).toBe("string");
    const home = (await s.get("/api/student/home")).body;
    expect((await s.get("/api/pack/home")).body).toEqual(home);
    expect((await s.get("/api/pack/timetable")).body).toEqual({ grid: home.grid, week: home.week });
    expect((await s.get("/api/pack/homework")).body).toEqual(home.homework);
    expect((await s.get("/api/pack/notices")).body).toEqual(home.notices);
    expect((await s.get("/api/pack/material")).body).toEqual(home.material);
    expect((await s.get("/api/pack/card")).body).toEqual((await s.get("/api/student/card")).body);
    expect((await s.get("/api/pack/doubts")).body).toMatchObject({ ...(await s.get("/api/student/doubts")).body, messages: {} });
    expect((await s.get("/api/pack/requests")).body).toEqual((await s.get("/api/student/requests")).body);
    const att = (await s.get("/api/pack/attendance")).body;
    expect(att.summary).toEqual(home.attendance);
    expect(att.registers).toEqual((await s.get("/api/student/attendance")).body.rows);
    expect((await s.get("/api/pack/nope")).status).toBe(404);
  });

  it("answers with a version, and 304 when the phone already has it; never stored by a proxy", async () => {
    const { asha, bina } = await college(app);
    const s = await studentClient(app, asha.id);
    const first = await s.get("/api/pack/timetable");
    expect(first.headers["cache-control"]).toMatch(/no-store/);
    const tag = first.headers.etag;
    expect(tag).toBeTruthy();
    expect((await s.get("/api/pack/timetable").set("If-None-Match", tag)).status).toBe(304);
    expect((await s.get("/api/pack").then((r) => r.body.parts.timetable))).toBe(tag.replace(/"/g, ""));
    // The version belongs to the viewer: another student's phone never matches it, even for an equal body.
    const other = await studentClient(app, bina.id);
    expect((await other.get("/api/pack/timetable").set("If-None-Match", tag)).status).toBe(200);
  });

  it("holds nobody else's contacts or private fields and stays under 300 KB", async () => {
    const { asha, bina, chand } = await college(app);
    await prisma.student.update({ where: { id: bina.id }, data: { email: "bina.secret@example.com", address: "Secret Lane 9", dateOfBirth: day("2005-05-05") } });
    const s = await studentClient(app, asha.id);
    let total = 0;
    for (const part of STUDENT_PARTS) {
      const res = await s.get(`/api/pack/${part}`);
      expect(res.status).toBe(200);
      const text = JSON.stringify(res.body);
      total += text.length;
      for (const secret of [bina.phone!, chand.phone!, "bina.secret@example.com", "Secret Lane 9", "2005-05-05", bina.name, chand.name]) expect(text).not.toContain(secret);
    }
    expect(total).toBeLessThan(300 * 1024);
  });

  it("reads each part from the cache the second time", async () => {
    const { asha } = await college(app);
    const s = await studentClient(app, asha.id);
    await s.get("/api/pack/timetable");
    const loads = cacheStats().loads;
    await s.get("/api/pack/timetable");
    expect(cacheStats().loads).toBe(loads);
  });
});

describe("a teacher's pack", () => {
  it("lists the ten parts and each answers", async () => {
    const { sara } = await college(app);
    const index = (await sara.get("/api/pack")).body;
    expect(index.kind).toBe("teacher");
    expect(Object.keys(index.parts).sort()).toEqual([...TEACHER_PARTS].sort());
    for (const part of TEACHER_PARTS) expect((await sara.get(`/api/pack/${part}`)).status).toBe(200);
    expect((await sara.get("/api/pack/home")).status).toBe(404);
    expect((await sara.get("/api/pack/today")).body).toEqual((await sara.get("/api/class-attendance/mine?days=14")).body);
    expect((await sara.get("/api/pack/leave")).body).toEqual((await sara.get("/api/leave/mine")).body);
  });

  it("classes holds every class they teach, marked or not, with current students only", async () => {
    const { sara, rohan, meena, asha, bina, chand } = await college(app);
    // Nothing was ever marked: the class is still there.
    expect(await prisma.classAttendance.count()).toBe(0);
    const mine = (await sara.get("/api/pack/classes")).body as { classId: string; className: string; students: any[] }[];
    expect(mine.map((c) => c.classId)).toEqual(["bca1a"]);
    expect(mine[0].students.map((s) => s.rollNo)).toEqual(["26BCA001", "26BCA002"]);
    expect(Object.keys(mine[0].students[0]).sort()).toEqual(["fatherName", "id", "name", "phone", "photo", "rollNo"]);
    expect(mine[0].students[0]).toMatchObject({ id: asha.id, name: "Asha Kumari", fatherName: "Father Asha Kumari", phone: asha.phone, photo: null });
    // The phone is the student's own, never a parent's; and a teacher never gets one for a class that is not theirs.
    await prisma.student.update({ where: { id: asha.id }, data: { fatherPhone: "9111111111", motherPhone: "9222222222" } });
    clearCache();
    const saraText = JSON.stringify((await sara.get("/api/pack/classes")).body);
    expect(saraText).not.toContain("9111111111");
    expect(saraText).not.toContain("9222222222");
    const other = await prisma.student.findFirstOrThrow({ where: { sectionId: (await prisma.section.findFirstOrThrow({ where: { yearNumber: 2, label: "A" } })).id } });
    expect(other.phone).toBeTruthy();
    expect(saraText).not.toContain(other.phone!);
    // Rohan teaches two classes; the other teacher's uncovered class is not in Sara's part.
    expect(((await rohan.get("/api/pack/classes")).body as any[]).map((c) => c.classId).sort()).toEqual(["bca1a", "bca2a"]);
    expect(mine.some((c) => c.classId === "bca2a")).toBe(false);
    expect((await meena.get("/api/pack/classes")).body).toEqual([]);
    // Someone who left or passed out is not listed.
    await prisma.student.update({ where: { id: bina.id }, data: { status: "LEFT" } });
    await prisma.student.update({ where: { id: chand.id }, data: { status: "PASSED_OUT" } });
    clearCache();
    expect(((await sara.get("/api/pack/classes")).body as any[])[0].students.map((s: { id: string }) => s.id)).toEqual([asha.id]);
    expect(((await rohan.get("/api/pack/classes")).body as any[]).find((c) => c.classId === "bca2a").students).toEqual([]);
  });

  it("a live cover and an upcoming cover add the class, a finished or released one does not", async () => {
    const { sara } = await college(app);
    const key = async (k: string) => (await prisma.teacherKey.findUniqueOrThrow({ where: { key: k } })).teacherId;
    const ids = { absent: await key("mr-rohan"), cover: await key("ms-sara") };
    const make = (date: string, releasedAt: Date | null = null) =>
      prisma.coverAssignment.create({
        data: { date, period: 1, sectionId: "bca2a", absentKey: "mr-rohan", absentName: "Mr. Rohan", coverKey: "ms-sara", coverName: "Ms. Sara",
          absentTeacherId: ids.absent, coverTeacherId: ids.cover, releasedAt },
      });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 8, 21, 10, 0));
    const past = await make("2026-09-14");
    clearCache();
    expect(((await sara.get("/api/pack/classes")).body as any[]).map((c) => c.classId)).toEqual(["bca1a"]);
    await prisma.coverAssignment.delete({ where: { id: past.id } });
    await make("2026-09-23");
    clearCache();
    expect(((await sara.get("/api/pack/classes")).body as any[]).map((c) => c.classId).sort()).toEqual(["bca1a", "bca2a"]);
    await prisma.coverAssignment.deleteMany();
    await make("2026-09-21", new Date());
    clearCache();
    expect(((await sara.get("/api/pack/classes")).body as any[]).map((c) => c.classId)).toEqual(["bca1a"]);
  });

  it("registers holds the last 14 days of sheets only", async () => {
    const { sara, a } = await college(app);
    const sheet = (date: string, period: number) =>
      prisma.classAttendance.create({
        data: { date, period, sectionId: a.id, classId: "bca1a", className: "BCA 1st sem · A", subjectName: "Programming in C",
          teacherKey: "ms-sara", teacherName: "Ms. Sara", startsAt: "09:00", endsAt: "09:50" },
      });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 8, 21, 10, 0));
    await sheet("2026-09-21", 1);
    await sheet("2026-09-07", 1);
    clearCache();
    const dates = ((await sara.get("/api/pack/registers")).body.items as any[]).map((i) => i.date);
    expect(dates).toEqual(["2026-09-21"]);
  });

  it("fits under 1 MB for 12 classes of 70 students", async () => {
    const { sara } = await college(app);
    const tt = await prisma.timetable.findFirstOrThrow({ where: { stage: "PUBLISHED" } });
    const config = tt.config as any;
    const cells = tt.cells as any;
    const labels = "BCDEFGHIJKL".split("");
    for (const L of labels) {
      config.sections.push({ id: `bca1${L.toLowerCase()}`, name: `BCA 1st sem · ${L}`, program: "bca", year: 1, section: L });
      cells[`bca1${L.toLowerCase()}|Monday|1`] = { subjectId: "c", teacherId: "ms-sara", roomId: "r1", locked: false, note: "" };
    }
    await prisma.timetable.update({ where: { id: tt.id }, data: { config, cells } });
    await syncCatalog();
    const stream = await prisma.stream.findFirstOrThrow({ where: { code: "BCA" } });
    let serial = 100;
    for (const L of ["A", ...labels]) {
      const sec = await prisma.section.findFirstOrThrow({ where: { streamId: stream.id, yearNumber: 1, label: L } });
      const have = await prisma.student.count({ where: { sectionId: sec.id } });
      await prisma.student.createMany({
        data: Array.from({ length: 70 - have }, () => {
          serial++;
          return {
            rollNo: `26BCA${serial}`, admissionYear: 2026, serial, name: `Student Number ${serial} Of Long Name`, sectionId: sec.id,
            fatherName: `Father Of Student Number ${serial}`, phone: "9876543210",
          };
        }),
      });
    }
    // 70 photos' versions are counted too: a few have one.
    clearCache();
    const res = await sara.get("/api/pack/classes");
    const body = res.body as { classId: string; students: unknown[] }[];
    expect(body).toHaveLength(12);
    expect(body.every((c) => c.students.length === 70)).toBe(true);
    expect(JSON.stringify(body).length).toBeLessThan(1024 * 1024);
    let total = 0;
    for (const part of TEACHER_PARTS) total += JSON.stringify((await sara.get(`/api/pack/${part}`)).body).length;
    expect(total).toBeLessThan(1024 * 1024);
    expect(JSON.stringify(body)).toContain("9876543210");
  });
});

describe("small photos", () => {
  it("gives a teacher 96-pixel JPEGs for students of classes they teach, marked or not", async () => {
    const { sara, asha, bina } = await college(app);
    await givePhoto(asha.id);
    const res = await sara.get(`/api/pack/photos?ids=${asha.id},${bina.id}`);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toMatch(/no-store/);
    expect(res.body.photos).toHaveLength(1);
    const p = res.body.photos[0];
    expect(p.id).toBe(asha.id);
    const jpeg = Buffer.from(p.jpeg, "base64");
    expect(jpeg.length).toBeLessThan(15 * 1024);
    const meta = await sharp(jpeg).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.width!).toBeLessThanOrEqual(96);
    expect(meta.height!).toBeLessThanOrEqual(96);
    // The version in the class list is the version the photo comes with.
    const list = (await sara.get("/api/pack/classes")).body as any[];
    expect(list[0].students.find((s: { id: string }) => s.id === asha.id).photo).toBe(p.v);
  });

  it("leaves out a student of another teacher's class, and one who has left", async () => {
    const { sara, rohan, asha, bina, chand } = await college(app);
    await givePhoto(chand.id);
    await givePhoto(bina.id);
    // Chand is in bca2a: Rohan's, not Sara's.
    expect((await sara.get(`/api/pack/photos?ids=${chand.id}`)).body.photos).toEqual([]);
    expect((await rohan.get(`/api/pack/photos?ids=${chand.id}`)).body.photos.map((p: any) => p.id)).toEqual([chand.id]);
    await prisma.student.update({ where: { id: bina.id }, data: { status: "LEFT" } });
    clearCache();
    expect((await sara.get(`/api/pack/photos?ids=${bina.id},${asha.id}`)).body.photos).toEqual([]);
    // Nothing is said about students that do not exist.
    expect((await sara.get("/api/pack/photos?ids=nobody")).body.photos).toEqual([]);
  });

  it("refuses more than 20 ids, and no ids", async () => {
    const { sara } = await college(app);
    const ids = Array.from({ length: 21 }, (_, i) => `id${i}`).join(",");
    expect((await sara.get(`/api/pack/photos?ids=${ids}`)).status).toBe(422);
    expect((await sara.get("/api/pack/photos")).status).toBe(422);
    expect((await sara.get(`/api/pack/photos?ids=${ids.split(",").slice(0, 20).join(",")}`)).status).toBe(200);
  });
});

describe("a teacher's parts follow the date", () => {
  it("a new day is a new read, the same day is not", async () => {
    const { sara } = await college(app);
    const user = await prisma.user.findFirstOrThrow({ where: { username: "sara" } }).catch(() => null);
    expect(user).not.toBeNull();
    const d1 = new Date("2026-09-14T04:00:00.000Z");
    const d2 = new Date("2026-09-14T05:00:00.000Z");
    const d3 = new Date("2026-09-15T04:00:00.000Z");
    await packPart(user!.id, "teacher", "today", d1);
    const a = cacheStats().loads;
    await packPart(user!.id, "teacher", "today", d2);
    expect(cacheStats().loads).toBe(a);
    await packPart(user!.id, "teacher", "today", d3);
    expect(cacheStats().loads).toBeGreaterThan(a);
    expect(sara).toBeTruthy();
  });
});

describe("a photo is never lost", () => {
  it("replacing or removing keeps the old photo in the archive, and no route or pack part serves it", async () => {
    const { sara, asha } = await college(app);
    const a = await picture();
    await setPhoto("actor", asha.id, a);
    const b = await sharp({ create: { width: 300, height: 300, channels: 3, background: "#aa4444" } }).jpeg().toBuffer();
    await setPhoto("actor", asha.id, b);
    let kept = await prisma.studentPhotoArchive.findMany({ where: { studentId: asha.id }, orderBy: { archivedAt: "asc" } });
    expect(kept).toHaveLength(1);
    expect(kept[0].reason).toBe("replaced");
    expect(Buffer.from(kept[0].bytes).equals(a)).toBe(true);
    await removePhoto("actor", asha.id);
    kept = await prisma.studentPhotoArchive.findMany({ where: { studentId: asha.id }, orderBy: { archivedAt: "asc" } });
    expect(kept.map((k) => k.reason)).toEqual(["replaced", "removed"]);
    expect(Buffer.from(kept[1].bytes).equals(b)).toBe(true);
    // A teacher asking for the student gets nothing back, and the archive has no door.
    const res = await sara.get(`/api/pack/photos?ids=${asha.id}`);
    expect(JSON.stringify(res.body)).not.toContain(kept[0].id);
    for (const url of [`/api/students/${asha.id}/photo/archive`, `/api/student-photo-archive`]) {
      expect((await sara.get(url)).status).toBeGreaterThanOrEqual(400);
    }
  });
});

describe("packVersion", () => {
  it("is 16 hex characters of the content, and changes with it", () => {
    expect(packVersion({ a: 1 })).toMatch(/^[0-9a-f]{16}$/);
    expect(packVersion({ a: 1 })).toBe(packVersion({ a: 1 }));
    expect(packVersion({ a: 1 })).not.toBe(packVersion({ a: 2 }));
  });
});
