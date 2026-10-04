import { beforeEach, describe, expect, it } from "vitest";
import { resetDomain } from "./helpers.js";
import * as streams from "../src/services/streams.js";
import * as subjects from "../src/services/subjects.js";
import { ValidationError } from "../src/services/errors.js";

beforeEach(resetDomain);

async function bca() {
  return streams.createStream({ code: "BCA", name: "BCA", durationYears: 3 });
}

describe("subjects", () => {
  it("creates a THEORY subject", async () => {
    const s = await bca();
    const sub = await subjects.createSubject({
      streamId: s.id, year: 1, code: "BCA101", name: "Maths I", kind: "THEORY", theoryPeriodsPerWeek: 4,
    });
    expect(sub.kind).toBe("THEORY");
    expect(sub.labPeriodsPerWeek).toBe(0);
  });

  it("rejects a THEORY subject that carries lab periods", async () => {
    const s = await bca();
    await expect(subjects.createSubject({
      streamId: s.id, year: 1, code: "BCA102", name: "Bad", kind: "THEORY", theoryPeriodsPerWeek: 3, labPeriodsPerWeek: 2,
    })).rejects.toBeInstanceOf(ValidationError);
  });

  it("requires both counts for a COMBINED subject", async () => {
    const s = await bca();
    await expect(subjects.createSubject({
      streamId: s.id, year: 2, code: "BCA201", name: "DBMS", kind: "COMBINED", theoryPeriodsPerWeek: 3,
    })).rejects.toBeInstanceOf(ValidationError);
    const ok = await subjects.createSubject({
      streamId: s.id, year: 2, code: "BCA201", name: "DBMS", kind: "COMBINED", theoryPeriodsPerWeek: 3, labPeriodsPerWeek: 2,
    });
    expect(ok.theoryPeriodsPerWeek).toBe(3);
    expect(ok.labPeriodsPerWeek).toBe(2);
  });

  it("rejects a year beyond the stream duration", async () => {
    const s = await bca();
    await expect(subjects.createSubject({
      streamId: s.id, year: 5, code: "X", name: "X", kind: "THEORY", theoryPeriodsPerWeek: 1,
    })).rejects.toBeInstanceOf(ValidationError);
  });
});
