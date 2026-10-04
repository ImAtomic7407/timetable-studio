import { beforeEach, describe, expect, it } from "vitest";
import { resetDomain } from "./helpers.js";
import * as streams from "../src/services/streams.js";
import * as subjects from "../src/services/subjects.js";
import * as teachers from "../src/services/teachers.js";
import { NotFoundError, ValidationError } from "../src/services/errors.js";

beforeEach(resetDomain);

describe("teacher management", () => {
  it("creates a teacher with sensible default caps", async () => {
    const t = await teachers.createTeacher({ employeeCode: "T001", name: "Dr. Ravi" });
    expect(t.maxPeriodsPerWeek).toBe(24);
    expect(t.designation).toBe("FACULTY");
  });

  it("rejects an absurd cap", async () => {
    await expect(teachers.createTeacher({ employeeCode: "T002", name: "X", maxPeriodsPerWeek: 0 }))
      .rejects.toBeInstanceOf(ValidationError);
  });

  it("sets a subject specialization, and its tier can be changed idempotently", async () => {
    const s = await streams.createStream({ code: "BCA", name: "BCA" });
    const sub = await subjects.createSubject({
      streamId: s.id, year: 1, code: "BCA101", name: "Maths", kind: "THEORY", theoryPeriodsPerWeek: 4,
    });
    const t = await teachers.createTeacher({ employeeCode: "T003", name: "Prof. Meera" });

    await teachers.setSpecialization(t.id, sub.id, "SECONDARY");
    await teachers.setSpecialization(t.id, sub.id, "PRIMARY"); // upsert, not a duplicate

    const full = await teachers.getTeacher(t.id);
    expect(full.subjectSpecializations).toHaveLength(1);
    expect(full.subjectSpecializations[0].tier).toBe("PRIMARY");
  });

  it("refuses to specialize a teacher in a subject that doesn't exist", async () => {
    const t = await teachers.createTeacher({ employeeCode: "T004", name: "X" });
    await expect(teachers.setSpecialization(t.id, "ghost-subject", "PRIMARY"))
      .rejects.toBeInstanceOf(NotFoundError);
  });

  it("records availability blocks, including a whole-day block", async () => {
    const t = await teachers.createTeacher({ employeeCode: "T005", name: "X" });
    await teachers.addAvailabilityBlock(t.id, { dayOfWeek: "MONDAY", periodNumber: 1, reason: "meeting" });
    await teachers.addAvailabilityBlock(t.id, { dayOfWeek: "FRIDAY", periodNumber: null, reason: "off" });
    const full = await teachers.getTeacher(t.id);
    expect(full.availabilityBlocks).toHaveLength(2);
    expect(full.availabilityBlocks.some((b) => b.periodNumber === null)).toBe(true);
  });

  it("attaches a teacher to a stream", async () => {
    const s = await streams.createStream({ code: "BBA", name: "BBA" });
    const t = await teachers.createTeacher({ employeeCode: "T006", name: "X" });
    await teachers.assignStream(t.id, s.id, true);
    const full = await teachers.getTeacher(t.id);
    expect(full.streamAssignments).toHaveLength(1);
    expect(full.streamAssignments[0].isPrimary).toBe(true);
  });
});
