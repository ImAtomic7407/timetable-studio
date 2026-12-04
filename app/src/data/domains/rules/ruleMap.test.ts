import { describe, expect, it } from "vitest";
import { toAppRule, toWriteBody, type BackendRuleDTO } from "./ruleMap";

const dto = (key: string, special: boolean | null): BackendRuleDTO => ({
  key, description: "", isHardByDefault: true, defaultWeight: 100,
  isHard: null, weight: null, params: null, notes: null, special,
});

describe("special rules across the wire", () => {
  it("an untouched rule takes its default: both clash rules start special", () => {
    expect(toAppRule(dto("teacher_clash", null))?.special).toBe(true);
    expect(toAppRule(dto("room_clash", null))?.special).toBe(true);
  });

  it("a saved mark wins, either way, and is sent back on save", () => {
    const off = toAppRule(dto("teacher_clash", false))!;
    expect(off.special).toBe(false);
    expect(toWriteBody(off).special).toBe(false);
    const on = toAppRule(dto("room_clash", true))!;
    expect(toWriteBody({ ...on, special: undefined }).special).toBe(true);
  });
});
