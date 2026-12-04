import { describe, expect, it } from "vitest";
import { ApiError } from "../data/api/apiClient";
import { loadFailQuiet, mayLoadOfficeLists } from "./officeLists";

describe("when a sign-in may load the office lists (users, setup, timetables)", () => {
  it("loads for a staff account that has its own password", () => {
    expect(mayLoadOfficeLists({ roleKey: "registrar", mustChangePassword: false })).toBe(true);
    expect(mayLoadOfficeLists({ roleKey: "teacher", mustChangePassword: false })).toBe(true);
  });

  it("waits while the person must still choose their own password — the server refuses every list until then", () => {
    expect(mayLoadOfficeLists({ roleKey: "registrar", mustChangePassword: true })).toBe(false);
    expect(mayLoadOfficeLists({ roleKey: "dev", mustChangePassword: true })).toBe(false);
  });

  it("never loads for a student, who reads only the student pages", () => {
    expect(mayLoadOfficeLists({ roleKey: "student", mustChangePassword: false })).toBe(false);
  });

  it("does nothing when nobody is signed in", () => {
    expect(mayLoadOfficeLists(null)).toBe(false);
    expect(mayLoadOfficeLists(undefined)).toBe(false);
  });
});

/** Same name as the client's "no answer" error (its own message reads the page address, missing here). */
const noAnswer = () => Object.assign(new Error("no answer"), { name: "BackendUnreachableError" });

describe("when a list that did not load stays quiet", () => {
  it("stays quiet only for no answer on a device that keeps the copy", () => {
    expect(loadFailQuiet(noAnswer(), true)).toBe(true);
  });

  it("still shows no answer where no copy is kept (the office)", () => {
    expect(loadFailQuiet(noAnswer(), false)).toBe(false);
  });

  it("always shows a real refusal", () => {
    expect(loadFailQuiet(new ApiError("Not allowed", 403, null, null), true)).toBe(false);
    expect(loadFailQuiet(new ApiError("Broken", 500, null, null), true)).toBe(false);
    expect(loadFailQuiet("odd", true)).toBe(false);
  });
});
