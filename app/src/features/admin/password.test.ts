import { describe, expect, it } from "vitest";
import { passwordProblem } from "./password";

describe("passwordProblem", () => {
  it("lets a good change through", () => {
    expect(passwordProblem("old-pass-1", "new-pass-22", "new-pass-22")).toBeNull();
  });
  it("asks for each thing that is missing, in plain words", () => {
    expect(passwordProblem("", "new-pass-22", "new-pass-22")).toMatch(/current password/);
    expect(passwordProblem("old-pass-1", "short", "short")).toMatch(/at least 8/);
    expect(passwordProblem("old-pass-1", "old-pass-1", "old-pass-1")).toMatch(/different/);
    expect(passwordProblem("old-pass-1", "new-pass-22", "new-pass-23")).toMatch(/do not match/);
  });
});
