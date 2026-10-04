import { beforeEach, describe, expect, it } from "vitest";
import { resetDomain } from "./helpers.js";
import * as streams from "../src/services/streams.js";
import * as sections from "../src/services/sections.js";
import { ConflictError, NotFoundError, ValidationError } from "../src/services/errors.js";

beforeEach(resetDomain);

async function bca() {
  return streams.createStream({ code: "BCA", name: "BCA", durationYears: 3 });
}

describe("sections (batches)", () => {
  it("creates a section within the stream's year range, defaulting free periods to 3", async () => {
    const s = await bca();
    const sec = await sections.createSection({ streamId: s.id, yearNumber: 2, label: "A" });
    expect(sec.freePeriodsPerWeek).toBe(3);
    expect(await sections.listSections({ streamId: s.id })).toHaveLength(1);
  });

  it("refuses a year outside the stream's duration", async () => {
    const s = await bca();
    await expect(sections.createSection({ streamId: s.id, yearNumber: 4, label: "A" }))
      .rejects.toBeInstanceOf(ValidationError);
  });

  it("refuses a section under a stream that doesn't exist", async () => {
    await expect(sections.createSection({ streamId: "ghost", yearNumber: 1, label: "A" }))
      .rejects.toBeInstanceOf(NotFoundError);
  });

  it("refuses two sections with the same (stream, year, label)", async () => {
    const s = await bca();
    await sections.createSection({ streamId: s.id, yearNumber: 1, label: "A" });
    await expect(sections.createSection({ streamId: s.id, yearNumber: 1, label: "A" }))
      .rejects.toBeInstanceOf(ConflictError);
  });
});
