import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./platform", () => ({ isNative: () => true, keepsCopy: () => true, usesCopy: () => true }));

import { studentCode } from "@core/studentCode";
import type { Meeting, Sheet } from "../features/teacherApp/classAttendance";
import {
  buildSheet, collegeOrPhone, getOnPhone, localScan, markOnPhone, marked, openOnPhone, openRefusal, phoneSheetId, readCard,
  refOfPhoneId, rememberSheet, scanOnPhone, windows, type RosterClass,
} from "./localReplies";
import { ApiError, BackendUnreachableError } from "../data/api/apiClient";
import { saveMarkKey, waiting } from "./queue";
import { db } from "./store";
import { createVault, seal, setRoundsForTests, unlock, wipeAll } from "./vault";

/** Local clock: class 1 on 20 Nov runs 09:00–09:50. */
const at = (hhmm: string, day = 20) => new Date(2026, 10, day, Number(hhmm.slice(0, 2)), Number(hhmm.slice(3)));

const meeting: Meeting = {
  date: "2026-11-20", period: 1, classId: "bca1a", className: "BCA 1 A", subjectName: "Maths",
  startsAt: "09:00", endsAt: "09:50", roomName: "101", cover: false, sheet: null, canOpen: true,
};
const asha = { id: "s1", rollNo: "26BCA001", name: "Asha Kumari", fatherName: "Ramesh Kumar", phone: "9800000001", photo: "v1" };
const ravi = { id: "s2", rollNo: "26BCA002", name: "Ravi Das", fatherName: null, phone: null, photo: null };
const neha = { id: "s9", rollNo: "26BCA009", name: "Neha Sinha", fatherName: "Mohan Sinha", phone: "9800000009", photo: null };
const rosterA: RosterClass = { classId: "bca1a", className: "BCA 1 A", students: [asha, ravi] };
const rosterB: RosterClass = { classId: "bca1b", className: "BCA 1 B", students: [neha] };

/** A signed card's shape: the student code + a key version + a signature (only the server checks the last part). */
const pass = (roll: string) => `${studentCode(roll)}1${"S".repeat(8)}`;

describe("the times a register allows", () => {
  it("opens 5 minutes early, scans until 10 minutes after, changes for 48 hours", () => {
    const w = windows("2026-11-20", "09:00", "09:50");
    expect(w.opensAt).toEqual(at("08:55"));
    expect(w.scanUntil).toEqual(at("10:00"));
    expect(w.editableUntil).toEqual(at("09:50", 22));
  });

  it("refuses to open too early, too late, or without the class lists", () => {
    expect(openRefusal(meeting, rosterA, at("08:54"))).toBe("This class opens 5 minutes before it starts.");
    expect(openRefusal(meeting, rosterA, at("08:55"))).toBeNull();
    expect(openRefusal(meeting, rosterA, at("09:51", 22))).toContain("48 hours");
    expect(openRefusal(undefined, rosterA, at("09:00"))).toContain("can't be opened on this phone yet");
    expect(openRefusal(meeting, undefined, at("09:00"))).toContain("can't be opened on this phone yet");
  });

  it("refuses a teacher who is not in, as the college would", () => {
    expect(openRefusal({ ...meeting, away: "not_in" }, rosterA, at("09:00"))).toContain("not marked in");
    expect(openRefusal({ ...meeting, away: "on_leave" }, rosterA, at("09:00"))).toContain("on leave");
    expect(openRefusal({ ...meeting, away: "came_after" }, rosterA, at("09:00"))).toContain("after this class ended");
    expect(openRefusal({ ...meeting, away: null }, rosterA, at("09:00"))).toBeNull();
  });

  it("refuses the teacher's own class while another teacher covers it or has taken it, as the college would", () => {
    expect(openRefusal({ ...meeting, coveredBy: "Mr. Rohan" }, rosterA, at("09:00"))).toBe("Mr. Rohan is taking this class.");
    expect(openRefusal({ ...meeting, takenBy: "Ms. Siya" }, rosterA, at("09:00"))).toBe("Ms. Siya has already taken this class's attendance.");
    expect(openRefusal({ ...meeting, coveredBy: null, takenBy: null }, rosterA, at("09:00"))).toBeNull();
  });

  it("a phone register's id gives back its class meeting, and nothing else does", () => {
    expect(refOfPhoneId(phoneSheetId(meeting))).toEqual({ date: "2026-11-20", period: 1, classId: "bca1a" });
    expect(refOfPhoneId("ck123")).toBeNull();
    expect(refOfPhoneId("phone:20-11-2026|1|bca1a")).toBeNull();
  });
});

describe("building a register", () => {
  it("from the class list: everyone absent, photos noted, counts made", () => {
    const s = buildSheet(meeting, rosterA, null, at("09:10"));
    expect(s.id).toBe(phoneSheetId(meeting));
    expect(s.students.map((x) => [x.name, x.present, x.hasPhoto, x.phone])).toEqual([
      ["Asha Kumari", false, true, "9800000001"],
      ["Ravi Das", false, false, null],
    ]);
    expect([s.present, s.total, s.canScan, s.canEdit]).toEqual([0, 2, true, true]);
  });

  it("from the copy last seen from the college: its id and its marks, with the clock deciding again", () => {
    const kept = { ...buildSheet(meeting, rosterA, null, at("09:10")), id: "server-1", teacherName: "Sara" };
    const one = marked(kept, "s1", true, "scan", at("09:11"));
    const s = buildSheet(meeting, rosterA, { ...one, canScan: true, present: 99 }, at("10:30"));
    expect(s.id).toBe("server-1");
    expect(s.teacherName).toBe("Sara");
    expect([s.present, s.total, s.canScan, s.canEdit]).toEqual([1, 2, false, true]);
  });

  it("a mark made here is counted, and taking it back clears how and when", () => {
    const s = buildSheet(meeting, rosterA, null, at("09:10"));
    const on = marked(s, "s2", true, "by_hand", at("09:12"));
    expect(on.students[1]).toMatchObject({ present: true, how: "by_hand", markedAt: at("09:12").toISOString() });
    expect(on.present).toBe(1);
    const off = marked(on, "s2", false, "by_hand", at("09:13"));
    expect(off.students[1]).toMatchObject({ present: false, how: null, markedAt: null });
    expect(off.present).toBe(0);
  });
});

describe("reading a card without the college", () => {
  it("knows a signed card, an old unsigned one, and anything else", () => {
    expect(readCard(pass("26BCA001"))).toMatchObject({ kind: "pass", rollNo: "26BCA001" });
    expect(readCard(studentCode("26BCA001"))).toMatchObject({ kind: "unsigned", rollNo: "26BCA001" });
    expect(readCard(` ${pass("26BCA001").toLowerCase()} `)).toMatchObject({ kind: "pass", rollNo: "26BCA001" });
    for (const junk of ["", "hello", "X".repeat(18), "X".repeat(27), pass("26BCA001") + "Z"]) expect(readCard(junk).kind).toBe("none");
  });
});

describe("a scan answered on the phone", () => {
  const sheet = () => buildSheet(meeting, rosterA, null, at("09:10"));

  it("a student of this class is marked, with name, father, phone and photo for the strip", () => {
    const { reply, mark } = localScan(sheet(), [rosterA, rosterB], pass("26BCA001"));
    expect(reply).toMatchObject({ result: "marked", present: 1, total: 2 });
    expect(reply.student).toMatchObject({ studentId: "s1", name: "Asha Kumari", fatherName: "Ramesh Kumar", phone: "9800000001", hasPhoto: true, className: "BCA 1 A" });
    expect(mark).toEqual({ studentId: "s1", code: pass("26BCA001") });
  });

  it("a student of another class says which class, and marks nobody", () => {
    const { reply, mark } = localScan(sheet(), [rosterA, rosterB], pass("26BCA009"));
    expect(reply).toMatchObject({ result: "not_in_class", student: { name: "Neha Sinha", className: "BCA 1 B" } });
    expect(reply.student).not.toHaveProperty("phone");
    expect(mark).toBeNull();
  });

  it("a roll number on none of this teacher's lists shows no one", () => {
    const { reply, mark } = localScan(sheet(), [rosterA], pass("26BCA777"));
    expect(reply).toMatchObject({ result: "not_in_class", student: null });
    expect(mark).toBeNull();
  });

  it("an old unsigned card, a second scan and a non-code mark nobody", () => {
    expect(localScan(sheet(), [rosterA], studentCode("26BCA001"))).toMatchObject({ reply: { result: "unsigned" }, mark: null });
    const already = marked(sheet(), "s1", true, "scan", at("09:11"));
    expect(localScan(already, [rosterA], pass("26BCA001"))).toMatchObject({ reply: { result: "already", present: 1 }, mark: null });
    expect(localScan(sheet(), [rosterA], "https://example.com")).toMatchObject({ reply: { result: "not_a_code", student: null }, mark: null });
  });
});

// ---- On the phone's store ------------------------------------------------------------------

const ana = { userId: "u1", username: "ana", name: "Ana", kind: "teacher" as const, secret: "pass-one", birthDate: "1990-01-01", token: "tok-1", user: { id: "u1" } };

async function phoneWith(parts: { today?: unknown; classes?: unknown }, key = true) {
  await createVault(ana, new Date());
  if (key) await saveMarkKey("k-AbC_123-markkey");
  const store = await db();
  if (parts.today) await store.put("pack", await seal(parts.today), "today");
  if (parts.classes) await store.put("pack", await seal(parts.classes), "classes");
}

describe("the register on the phone", () => {
  beforeEach(async () => {
    vi.useFakeTimers({ now: at("09:10"), toFake: ["Date"] });
    setRoundsForTests(1000);
    await wipeAll();
  });
  afterEach(() => vi.useRealTimers());

  const pack = { today: { today: "2026-11-20", meetings: [meeting] }, classes: [rosterA, rosterB] };

  it("opens a class from the class lists, and a scan is kept to send and stays on the register", async () => {
    await phoneWith(pack);
    const s = await openOnPhone(meeting);
    expect([s.id, s.total, s.present]).toEqual([phoneSheetId(meeting), 2, 0]);

    const r = await scanOnPhone(s.id, pass("26BCA001"));
    expect(r.result).toBe("marked");
    const items = await waiting();
    expect(items).toHaveLength(1);
    expect(items[0].item.kind).toBe("attendance.scan");
    expect(JSON.parse(items[0].item.payload)).toEqual({ date: "2026-11-20", period: 1, classId: "bca1a", code: pass("26BCA001") });

    const again = await getOnPhone(s.id);
    expect(again.students.find((x) => x.studentId === "s1")).toMatchObject({ present: true, how: "scan" });
    expect((await scanOnPhone(s.id, pass("26BCA001"))).result).toBe("already");
    expect(await waiting()).toHaveLength(1);
  });

  it("a scan that marks nobody keeps nothing to send", async () => {
    await phoneWith(pack);
    const s = await openOnPhone(meeting);
    expect((await scanOnPhone(s.id, pass("26BCA009"))).result).toBe("not_in_class");
    expect((await scanOnPhone(s.id, "nonsense")).result).toBe("not_a_code");
    expect(await waiting()).toHaveLength(0);
  });

  it("carries on from the copy last seen from the college, under its own id", async () => {
    await phoneWith(pack);
    const server: Sheet = { ...marked(buildSheet(meeting, rosterA, null, at("09:05")), "s2", true, "by_hand", at("09:05")), id: "ck-server" };
    await rememberSheet(server);
    const s = await getOnPhone("ck-server");
    expect([s.id, s.present]).toEqual(["ck-server", 1]);
    const after = await markOnPhone("ck-server", "s1", true);
    expect(after.present).toBe(2);
    expect((await openOnPhone(meeting)).present).toBe(2);
    expect(JSON.parse((await waiting())[0].item.payload)).toEqual({ date: "2026-11-20", period: 1, classId: "bca1a", studentId: "s1", present: true });
  });

  it("refuses what the college would refuse", async () => {
    await phoneWith(pack);
    const id = phoneSheetId(meeting);
    await expect(markOnPhone(id, "s9", true)).rejects.toMatchObject({ code: "not_in_class" });

    vi.setSystemTime(at("10:01"));
    expect(await unlock("pass-one", "1990-01-01")).toBe("ok");
    await expect(scanOnPhone(id, pass("26BCA001"))).rejects.toMatchObject({ code: "scan_closed" });
    expect((await markOnPhone(id, "s1", true)).present).toBe(1);

    vi.setSystemTime(at("09:51", 22));
    expect(await unlock("pass-one", "1990-01-01")).toBe("ok");
    await expect(openOnPhone(meeting)).rejects.toMatchObject({ code: "not_open", message: expect.stringContaining("48 hours") });
    expect(await waiting()).toHaveLength(1);
  });

  it("refuses a class that is not in this teacher's pack, and an unknown register", async () => {
    await phoneWith(pack);
    await expect(openOnPhone({ date: "2026-11-20", period: 2, classId: "bca1a" })).rejects.toMatchObject({ code: "not_open" });
    await expect(openOnPhone({ date: "2026-11-20", period: 1, classId: "bca9z" })).rejects.toMatchObject({ code: "not_open" });
    await expect(getOnPhone("ck-never-seen")).rejects.toMatchObject({ code: "not_open" });
    await wipeAll();
    await phoneWith({ today: pack.today });
    await expect(openOnPhone(meeting)).rejects.toMatchObject({ code: "not_open" });
  });

  it("without the signing key a mark is refused, never shown as made", async () => {
    await phoneWith(pack, false);
    const id = phoneSheetId(meeting);
    await expect(scanOnPhone(id, pass("26BCA001"))).rejects.toMatchObject({ code: "not_kept" });
    await expect(markOnPhone(id, "s1", true)).rejects.toMatchObject({ code: "not_kept" });
    expect((await getOnPhone(id)).present).toBe(0);
    expect(await waiting()).toHaveLength(0);
  });

  it("forgets kept registers older than three days", async () => {
    await phoneWith(pack);
    await rememberSheet({ ...buildSheet({ ...meeting, date: "2026-11-15" }, rosterA, null, at("09:10")), id: "old-1" });
    await rememberSheet({ ...buildSheet(meeting, rosterA, null, at("09:10")), id: "new-1" });
    const keys = ((await (await db()).getAllKeys("pack")) as string[]).filter((k) => k.startsWith("sheet:"));
    expect(keys).toEqual(["sheet:2026-11-20|1|bca1a"]);
  });
});

describe("the college first, else the phone", () => {
  beforeEach(async () => { setRoundsForTests(1000); await wipeAll(); });
  const phone = async () => "phone";

  it("uses the college's answer when it answers", async () => {
    expect(await collegeOrPhone(async () => "college", phone)).toBe("college");
  });

  it("answers from the phone when the college can't be reached", async () => {
    expect(await collegeOrPhone(async () => { throw new BackendUnreachableError(); }, phone)).toBe("phone");
  });

  it("never hides a refusal from the college behind the phone's answer", async () => {
    const no = new ApiError("Marks can be changed for 48 hours after the class.", 422, "sheet_closed", null);
    await expect(collegeOrPhone(async () => { throw no; }, phone)).rejects.toBe(no);
  });

  it("the phone's 'can't reach' words say nothing about servers", () => {
    expect(new BackendUnreachableError().message).toBe("This can't be shown just now. Try again in a moment.");
  });
});
