import { beforeEach, describe, expect, it } from "vitest";
import { resetDomain, prisma } from "./helpers.js";
import { account } from "./weekFixture.js";
import { notify, type NotificationKind } from "../src/services/notifications.js";
import { CATEGORIES, KINDS } from "../src/services/notificationKinds.js";

beforeEach(resetDomain);

/** Every kind the system sends. A new one must be added here and to the catalogue. */
const ALL: NotificationKind[] = [
  "leave.requested", "leave.approved", "leave.declined", "leave.cancelled", "leave.added",
  "cover.assigned", "cover.released", "cover.declined", "cover.kept",
  "message.toOffice", "message.toTeacher",
  "faceLogin.registered", "faceLogin.registeredByAdmin", "faceLogin.clash", "faceLogin.removed",
  "homework.posted", "notice.posted", "material.shared", "attendance.present",
  "library.given", "library.counted", "library.done", "library.cancelled",
  "doubt.asked", "doubt.answered",
];

describe("the kinds catalogue", () => {
  it("every kind is in the catalogue with a category that exists", () => {
    const cats = new Set(CATEGORIES.map((c) => c.key));
    for (const k of ALL) {
      expect(KINDS[k], k).toBeDefined();
      expect(cats.has(KINDS[k].category), k).toBe(true);
      expect(KINDS[k].label.length, k).toBeGreaterThan(3);
    }
    expect(Object.keys(KINDS).sort()).toEqual([...ALL].sort());
  });

  it("only sign-in and security cannot be switched off by a person", () => {
    expect(CATEGORIES.filter((c) => !c.mutable).map((c) => c.key)).toEqual(["security"]);
  });
});

describe("notify() listens to the college and to each person", () => {
  it("a kind switched off by the college reaches nobody", async () => {
    const a = await account("asha", "registrar");
    await prisma.notificationSwitch.create({ data: { kind: "homework.posted", on: false } });
    await notify([a.id], { kind: "homework.posted", title: "Homework in Maths" });
    expect(await prisma.notification.count()).toBe(0);
    // Other kinds still go.
    await notify([a.id], { kind: "notice.posted", title: "Notice: Holiday" });
    expect(await prisma.notification.count()).toBe(1);
  });

  it("a kind switched back on goes out again", async () => {
    const a = await account("asha", "registrar");
    await prisma.notificationSwitch.create({ data: { kind: "homework.posted", on: true } });
    await notify([a.id], { kind: "homework.posted", title: "Homework in Maths" });
    expect(await prisma.notification.count()).toBe(1);
  });

  it("a person who muted a category does not get its kinds; others do", async () => {
    const a = await account("asha", "registrar");
    const b = await account("bina", "registrar");
    await prisma.notificationMute.create({ data: { userId: a.id, category: "homework" } });
    await notify([a.id, b.id], { kind: "homework.posted", title: "Homework in Maths" });
    const rows = await prisma.notification.findMany();
    expect(rows.map((r) => r.userId)).toEqual([b.id]);
    // The mute is for that category only.
    await notify([a.id], { kind: "notice.posted", title: "Notice: Holiday" });
    expect(await prisma.notification.count({ where: { userId: a.id } })).toBe(1);
  });

  it("security kinds ignore mutes", async () => {
    const a = await account("asha", "registrar");
    await prisma.notificationMute.create({ data: { userId: a.id, category: "security" } });
    await notify([a.id], { kind: "faceLogin.removed", title: "Face sign-in removed" });
    expect(await prisma.notification.count()).toBe(1);
  });

  it("a muted person's account going away takes the mute with it", async () => {
    const a = await account("asha", "registrar");
    await prisma.notificationMute.create({ data: { userId: a.id, category: "homework" } });
    await prisma.user.delete({ where: { id: a.id } });
    expect(await prisma.notificationMute.count()).toBe(0);
  });
});
