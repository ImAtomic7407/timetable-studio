import { describe, expect, it } from "vitest";
import { pickable, takenBy, type ListTeacher } from "./standIn";
import type { Teacher } from "../../domain/types";

const t = (id: string, name: string, pool = false): Teacher =>
  ({ id, name, pool, department: "", email: "", maxPerDay: pool ? 99 : 4, maxPerWeek: pool ? 999 : 24, note: "" }) as Teacher;

describe("taking over a stand-in's classes", () => {
  const timetable = [t("mr-rohan", "Mr. Rohan"), t("pool-english", "English Dept", true)];
  const list: ListTeacher[] = [
    { id: "t1", name: "Ms. Sanha", employeeCode: "SANHA", status: "CURRENT" },
    { id: "t2", name: "Mr. Rohan", employeeCode: "ROHAN", status: "CURRENT", keys: [{ key: "mr-rohan" }] },
    { id: "t3", name: "Dr. Gone", employeeCode: "GONE", status: "LEFT" },
    { id: "t4", name: "Fr. Abel", employeeCode: "ABEL" },
  ];

  it("offers current teachers not already on this timetable, by name", () => {
    expect(pickable(list, timetable, "pool-english").map((p) => p.name)).toEqual(["Fr. Abel", "Ms. Sanha"]);
  });

  it("gives the stand-in the person's name and a real teacher's caps", () => {
    expect(takenBy(timetable[1], list[0])).toMatchObject({ id: "pool-english", name: "Ms. Sanha", pool: false, maxPerDay: 4, maxPerWeek: 24 });
  });
});
