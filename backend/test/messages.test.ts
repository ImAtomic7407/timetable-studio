import { beforeEach, describe, expect, it } from "vitest";
import { resetDomain, authed, prisma } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { account, mon, publishSmallWeek, MONDAY as DATE } from "./weekFixture.js";
import { markByHand } from "../src/services/attendance.js";
import { assign, coverDay, takeBack } from "../src/services/cover.js";
import { decideLeave, requestLeave } from "../src/services/leave.js";
import { hashPassword } from "../src/auth/password.js";
import {
  acceptCover, answerDecline, coversById, declineCover, myCovers, myThread, readMine, sendMine, sendToTeacher, thread, threads,
} from "../src/services/messages.js";

const app = createApp();
beforeEach(resetDomain);

const REASON = "I have an exam duty in the lab then.";

/** Sara is away; Rohan covers her period 1 and has an account. */
async function rohanCovers() {
  await publishSmallWeek();
  for (const key of ["mr-rohan", "ms-meena"]) await markByHand({ teacherKey: key, date: DATE, at: "08:40" }, undefined, mon(8, 40));
  const rohan = await account("rohan", "teacher", "ROHAN");
  const office = await account("office", "registrar");
  await assign({ date: DATE, period: 1, sectionId: "bca1a", teacherKey: "mr-rohan" }, undefined, mon(8, 45));
  const [cover] = await myCovers(rohan.id, DATE, mon(8, 46));
  return { rohan, office, cover };
}

describe("a teacher's covers", () => {
  it("lists the covers they are down for, with the class details", async () => {
    const { cover } = await rohanCovers();
    expect(cover).toMatchObject({
      period: 1, start: "09:00", sectionName: "BCA 1st sem · A", subjectName: "Programming in C",
      absentName: "Ms. Sara", started: false, declined: null,
    });
  });

  it("comes a week at a time, and the notice names the cover so it can be opened", async () => {
    const { rohan, cover } = await rohanCovers();
    await prisma.user.update({ where: { id: rohan.id }, data: { passwordHash: await hashPassword("rohan12345") } });
    const t = await authed(app, "rohan", "rohan12345");
    const week = await t.get(`/api/messages/mine/covers?dates=${DATE},2026-09-22,not-a-date`).expect(200);
    expect(week.body.map((c: { id: string }) => c.id)).toEqual([cover.id]);
    const notices = await t.get("/api/notifications").expect(200);
    expect(notices.body.items.find((n: { kind: string }) => n.kind === "cover.assigned"))
      .toMatchObject({ subjectId: cover.id, body: expect.stringContaining("yours unless") });
  });

  it("refuses an account not linked to a teacher", async () => {
    const { office } = await rohanCovers();
    await expect(myCovers(office.id, DATE, mon(8, 46))).rejects.toMatchObject({ status: 403 });
  });
});

describe("taking a cover", () => {
  it("the office's note names the cover, whose buttons come from its id", async () => {
    const { rohan, cover } = await rohanCovers();
    const note = (await myThread(rohan.id)).find((m) => m.kind === "notice");
    expect(note).toMatchObject({ from: "office", coverId: cover.id });
    const [now] = await coversById(rohan.id, [cover.id, "no-such-cover"], mon(8, 46));
    expect(now).toMatchObject({ id: cover.id, accepted: null, declined: null });
  });

  it("I'll take it: writes the teacher's line once and withdraws an open request", async () => {
    const { rohan, cover } = await rohanCovers();
    await declineCover(rohan.id, cover.id, REASON, mon(8, 47));
    const [after] = await acceptCover(rohan.id, cover.id, mon(8, 48));
    expect(after).toMatchObject({ accepted: expect.any(String), declined: null });
    await acceptCover(rohan.id, cover.id, mon(8, 49));
    const mine = (await myThread(rohan.id)).filter((m) => m.kind === "cover.accepted");
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ from: "teacher", coverId: cover.id, body: expect.stringContaining("ignore my earlier request") });
    expect((await threads())[0].waiting).toBe(false);
  });

  it("a cover taken back has no buttons left", async () => {
    const { rohan, cover } = await rohanCovers();
    await takeBack(cover.id, undefined, mon(8, 50));
    expect(await coversById(rohan.id, [cover.id], mon(8, 51))).toEqual([]);
    await expect(acceptCover(rohan.id, cover.id, mon(8, 51))).rejects.toMatchObject({ status: 409 });
  });
});

describe("asking to be let off a cover", () => {
  it("needs a real reason, and tells the office", async () => {
    const { rohan, office, cover } = await rohanCovers();
    await expect(declineCover(rohan.id, cover.id, "busy", mon(8, 47))).rejects.toMatchObject({ status: 422 });

    const [after] = await declineCover(rohan.id, cover.id, REASON, mon(8, 47));
    expect(after.declined).toMatchObject({ note: REASON, answer: null });
    // The cover stays until the office answers.
    expect((await coverDay(DATE, mon(8, 48))).items[0].cover).toMatchObject({ teacherKey: "mr-rohan", declined: { note: REASON } });
    // Asking twice before an answer is refused.
    await expect(declineCover(rohan.id, cover.id, REASON, mon(8, 48))).rejects.toMatchObject({ status: 409 });

    const note = await prisma.notification.findFirstOrThrow({ where: { userId: office.id, kind: "cover.declined" } });
    expect(note.link).toBe("messages");
    const [t] = await threads();
    expect(t).toMatchObject({ userId: rohan.id, name: "Rohan", waiting: true, unread: 1 });
    expect(t.last).toMatchObject({ kind: "cover.declined", from: "teacher" });
  });

  it("cannot be asked once the class has begun, nor for someone else's cover", async () => {
    const { rohan, cover } = await rohanCovers();
    await expect(declineCover(rohan.id, cover.id, REASON, mon(9, 5))).rejects.toMatchObject({ status: 409 });
    const meena = await account("meena", "teacher", "MEENA");
    await expect(declineCover(meena.id, cover.id, REASON, mon(8, 50))).rejects.toMatchObject({ status: 404 });
  });

  it("let off: the cover is released and the class needs cover again", async () => {
    const { rohan, office, cover } = await rohanCovers();
    await declineCover(rohan.id, cover.id, REASON, mon(8, 47));
    const t = await answerDecline(cover.id, "let_off", undefined, office.id);
    expect(t?.waiting).toEqual([]);
    expect(t?.messages.at(-1)).toMatchObject({ kind: "cover.answer", from: "office" });
    expect((await coverDay(DATE, mon(8, 48))).items[0].cover).toBeNull();
    expect(await myCovers(rohan.id, DATE, mon(8, 48))).toEqual([]);
    const released = await prisma.notification.findFirstOrThrow({ where: { userId: rohan.id, kind: "cover.released" } });
    expect(released.body).toMatch(/let you off/);
    // The office's own note about the request is settled.
    expect(await prisma.notification.count({ where: { userId: office.id, kind: "cover.declined", readAt: null } })).toBe(0);
    await expect(answerDecline(cover.id, "keep", undefined, office.id)).rejects.toMatchObject({ status: 409 });
  });

  it("keep: the cover stays with them and they are told", async () => {
    const { rohan, office, cover } = await rohanCovers();
    await declineCover(rohan.id, cover.id, REASON, mon(8, 47));
    await answerDecline(cover.id, "keep", "Nobody else is free.", office.id);
    const [still] = await myCovers(rohan.id, DATE, mon(8, 48));
    expect(still.declined).toMatchObject({ answer: "keep" });
    const kept = await prisma.notification.findFirstOrThrow({ where: { userId: rohan.id, kind: "cover.kept" } });
    expect(kept.body).toBe("Nobody else is free.");
  });
});

describe("messages", () => {
  it("goes both ways and tracks what each side has read", async () => {
    const { rohan, office } = await rohanCovers();
    await expect(sendMine(rohan.id, "   ")).rejects.toMatchObject({ status: 422 });
    await sendMine(rohan.id, "Can I swap Friday period 2?");
    expect((await threads())[0]).toMatchObject({ unread: 1, waiting: false });

    await sendToTeacher(rohan.id, "Yes, with Meena.", office.id);
    expect((await threads())[0].unread).toBe(0); // replying reads the thread
    const mine = (await myThread(rohan.id)).filter((m) => m.kind === "text");
    expect(mine.map((m) => [m.from, m.read])).toEqual([["teacher", true], ["office", false]]);
    expect((await readMine(rohan.id)).at(-1)?.read).toBe(true);
    expect((await thread(rohan.id)).messages.filter((m) => m.kind === "text")).toHaveLength(2);
    expect(await prisma.notification.count({ where: { userId: rohan.id, kind: "message.toTeacher" } })).toBe(1);
  });

  it("keeps the office side behind attendance.mark", async () => {
    await publishSmallWeek();
    const user = await account("rohan", "teacher", "ROHAN");
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword("rohan12345") } });
    const t = await authed(app, "rohan", "rohan12345");
    expect((await t.get("/api/messages/threads")).status).toBe(403);
    expect((await t.post("/api/messages/mine").send({ body: "Hello" })).status).toBe(201);
    expect((await t.get("/api/messages/mine")).body).toHaveLength(1);
  });
});

describe("notes the system writes into the conversation", () => {
  it("tells the teacher when a cover is given and taken back", async () => {
    const { rohan, office, cover } = await rohanCovers();
    const [given] = await myThread(rohan.id);
    expect(given).toMatchObject({ kind: "notice", from: "office", coverId: cover.id, read: false });
    expect(given.body).toMatch(/^Please cover BCA 1st sem · A, period 1 \(09:00\)/);

    await takeBack(cover.id, office.id, mon(8, 50));
    const last = (await myThread(rohan.id)).at(-1)!;
    expect(last).toMatchObject({ kind: "notice", authorName: "Office" });
    expect(last.body).toMatch(/no longer need to cover period 1/);
  });

  it("follows leave: asked for (new to the office), then answered (new to the teacher)", async () => {
    await publishSmallWeek();
    const rohan = await account("rohan", "teacher", "ROHAN");
    const office = await account("office", "registrar");
    const asked = await requestLeave({ fromDate: "2030-01-07", reason: "Family function" }, rohan.id, mon(8, 0));
    expect((await threads())[0]).toMatchObject({ userId: rohan.id, unread: 1 });
    expect((await threads())[0].last).toMatchObject({ kind: "notice", from: "teacher" });

    await decideLeave(asked.id, { approve: true }, office.id, mon(9, 0));
    const last = (await myThread(rohan.id)).at(-1)!;
    expect(last).toMatchObject({ kind: "notice", from: "office", read: false });
    expect(last.body).toMatch(/was approved/);
  });
});

describe("changing your own password", () => {
  it("needs the current one, and signs out your other sessions", async () => {
    const user = await account("rohan", "teacher");
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword("rohan12345") } });
    const other = await authed(app, "rohan", "rohan12345");
    const t = await authed(app, "rohan", "rohan12345");

    expect((await t.post("/api/auth/me/password").send({ current: "wrong", next: "brand-new-pw" })).status).toBe(422);
    expect((await t.post("/api/auth/me/password").send({ current: "rohan12345", next: "short" })).status).toBe(422);
    expect((await t.post("/api/auth/me/password").send({ current: "rohan12345", next: "brand-new-pw" })).status).toBe(204);

    expect((await t.get("/api/auth/me")).status).toBe(200);
    expect((await other.get("/api/auth/me")).status).toBe(401);
    await expect(authed(app, "rohan", "rohan12345")).rejects.toThrow(/login failed/);
    await authed(app, "rohan", "brand-new-pw");
  });
});
