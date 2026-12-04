import { describe, expect, it } from "vitest";
import { ROLE_HOME } from "../../shell/nav";
import { firstOpen } from "../../store/serverTimetables";
import type { Timetable } from "../../domain/types";
import { indexWeek, registerLine, shortDate, type WeekLive } from "./weekLive";

const week: WeekLive = {
  from: "2026-10-12", to: "2026-10-17", today: "2026-10-14",
  dates: { Monday: "2026-10-12", Tuesday: "2026-10-13", Wednesday: "2026-10-14", Thursday: "2026-10-15", Friday: "2026-10-16", Saturday: "2026-10-17" },
  strength: { bca1a: 60 },
  registers: [{ id: "r1", classId: "bca1a", date: "2026-10-12", period: 2, teacherName: "Ms. Sara", present: 52, total: 60 }],
  covers: [{ classId: "bca1a", date: "2026-10-14", period: 3, coverName: "Mr. Rohan", absentName: "Dr. Anaya" }],
};

describe("the timetable's week", () => {
  const at = indexWeek(week);

  it("finds a cell's register, stand-in and strength on that weekday's date", () => {
    expect(at("bca1a", "Monday", 2)).toMatchObject({ date: "2026-10-12", when: "past", register: { id: "r1", present: 52 }, strength: 60 });
    expect(at("bca1a", "Wednesday", 3)).toMatchObject({ when: "today", cover: { coverName: "Mr. Rohan" }, register: undefined });
    expect(at("bca1a", "Friday", 1)?.when).toBe("later");
    // Another class, or the same class in another period, gets nothing of these.
    expect(at("bca1b", "Monday", 2)).toMatchObject({ register: undefined, strength: undefined });
    expect(at("bca1a", "Monday", 3)?.register).toBeUndefined();
  });

  it("says in plain words how the register stands", () => {
    expect(registerLine(at("bca1a", "Monday", 2)!)).toBe("52 of 60 present");
    expect(registerLine(at("bca1a", "Monday", 3)!)).toBe("No register taken");
    expect(registerLine(at("bca1a", "Wednesday", 1)!)).toBe("Register not taken yet");
    expect(registerLine(at("bca1a", "Saturday", 1)!)).toBe("Not held yet");
    expect(shortDate("2026-10-14", "Wednesday")).toBe("Wed 14 Oct");
  });

  it("opens the registrar on the timetable", () => {
    expect(ROLE_HOME.registrar).toBe("editor");
  });

  it("starts the registrar on the published timetable; others on the last one open, else a draft", () => {
    const list = [{ id: "old", status: "archived" }, { id: "d1", status: "draft" }, { id: "live", status: "published" }] as Timetable[];
    expect(firstOpen(list, "d1", true)?.id).toBe("live");
    expect(firstOpen(list, "d1")?.id).toBe("d1");
    expect(firstOpen(list, null)?.id).toBe("d1");
    expect(firstOpen(list.filter((t) => t.status !== "published"), "gone", true)?.id).toBe("d1");
  });
});
