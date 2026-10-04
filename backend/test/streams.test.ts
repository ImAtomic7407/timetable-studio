import { beforeEach, describe, expect, it } from "vitest";
import { resetDomain } from "./helpers.js";
import * as streams from "../src/services/streams.js";
import { ConflictError, NotFoundError } from "../src/services/errors.js";

beforeEach(resetDomain);

describe("streams", () => {
  it("creates and reads back a stream with the default duration", async () => {
    const s = await streams.createStream({ code: "BCA", name: "Bachelor of Computer Applications" });
    expect(s.durationYears).toBe(3);
    expect(await streams.getStream(s.id)).toMatchObject({ code: "BCA" });
    expect(await streams.listStreams()).toHaveLength(1);
  });

  it("updates and deletes", async () => {
    const s = await streams.createStream({ code: "BBA", name: "Business Admin", durationYears: 3 });
    const u = await streams.updateStream(s.id, { name: "Business Administration" });
    expect(u.name).toBe("Business Administration");
    await streams.deleteStream(s.id);
    await expect(streams.getStream(s.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("rejects a duplicate code with a conflict, not a raw Prisma error", async () => {
    await streams.createStream({ code: "BCOM", name: "Commerce" });
    await expect(streams.createStream({ code: "BCOM", name: "Commerce again" })).rejects.toBeInstanceOf(ConflictError);
  });

  it("404s on a missing stream", async () => {
    await expect(streams.getStream("nope")).rejects.toBeInstanceOf(NotFoundError);
  });
});
