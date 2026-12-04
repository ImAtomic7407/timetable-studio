import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./platform", () => ({ isNative: () => true, keepsCopy: () => true, usesCopy: () => true }));

import { photoUrl } from "./photos";
import { db } from "./store";
import { createVault, lockNow, seal, setRoundsForTests, wipeAll, wipePerson } from "./vault";

const teacher = { userId: "t1", username: "sara", name: "Sara", kind: "teacher" as const, secret: "pass-one", birthDate: null, token: "tok", user: { id: "t1" } };

async function phoneWithPhoto(): Promise<string> {
  await createVault(teacher);
  await (await db()).put("photos", await seal({ v: "1", jpeg: btoa("jpeg-bytes") }), "s1");
  const url = await photoUrl("s1");
  expect(url).toMatch(/^blob:/);
  return url!;
}

beforeEach(async () => {
  setRoundsForTests(1000);
  await wipeAll();
});
afterEach(() => vi.restoreAllMocks());

describe("student photos on a teacher's phone", () => {
  it("are let go when the phone locks, and a locked phone gives none", async () => {
    const url = await phoneWithPhoto();
    const revoke = vi.spyOn(URL, "revokeObjectURL");
    lockNow();
    expect(revoke).toHaveBeenCalledWith(url);
    expect(await photoUrl("s1")).toBeNull();
  });

  it("are let go when the teacher signs out, and when everything is cleared", async () => {
    const first = await phoneWithPhoto();
    const revoke = vi.spyOn(URL, "revokeObjectURL");
    await wipePerson();
    expect(revoke).toHaveBeenCalledWith(first);
    const second = await phoneWithPhoto();
    await wipeAll();
    expect(revoke).toHaveBeenCalledWith(second);
    expect(await (await db()).count("photos")).toBe(0);
  });
});
