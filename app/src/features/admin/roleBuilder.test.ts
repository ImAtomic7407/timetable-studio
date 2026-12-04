import { describe, expect, it } from "vitest";
import { aboveMe, holderOf, isBelow, keyFromName, lockedBecause, rolesFor, sameKeys, summary, whyNotGiven, type ServerRole } from "./roleBuilder";

const role = (key: string, extra: Partial<ServerRole> = {}): ServerRole => ({
  id: key, key, name: key, description: null, isSystem: false, forKind: null, userCount: 0, permissions: [], ...extra,
});

describe("role rules", () => {
  it("makes the server key from the name, never taking one in use", () => {
    expect(keyFromName("Exam office", [])).toBe("exam-office");
    expect(keyFromName("  Head of Dept. (BCA) ", [])).toBe("head-of-dept-bca");
    expect(keyFromName("Exam office", ["exam-office", "exam-office-2"])).toBe("exam-office-3");
    expect(keyFromName("2nd shift", [])).toMatch(/^role-2nd-shift$/);
    expect(keyFromName("ऑफिस", [])).toMatch(/^[a-z][a-z0-9.-]*$/);
  });

  it("counts the rows of tabs a role opens and where it may change things", () => {
    expect(summary([])).toBe("No office tabs");
    expect(summary(["audit.read"])).toBe("1 tab · view only");
    expect(summary(["setup.read", "rooms.write"])).toBe("5 tabs · changes 1");
    expect(summary([], true)).toBe("Everything");
  });

  it("keeps the developer and student roles out of the editor", () => {
    expect(lockedBecause(role("dev", { isSystem: true }))).toMatch(/everything/);
    expect(lockedBecause(role("student", { forKind: "STUDENT" }))).toMatch(/Students/);
    expect(lockedBecause(role("exam-office"))).toBeNull();
  });

  it("offers each account only the roles that fit it", () => {
    const all = [role("registrar"), role("teacher", { forKind: "TEACHER" }), role("student", { forKind: "STUDENT" }), role("hod")];
    expect(rolesFor(all, false).map((r) => r.key)).toEqual(["registrar", "hod"]);
    expect(rolesFor(all, true).map((r) => r.key)).toEqual(["registrar", "teacher", "hod"]);
  });

  it("sees two lists of keys in different order as the same", () => {
    expect(sameKeys(["a", "b"], ["b", "a"])).toBe(true);
    expect(sameKeys(["a"], ["a", "b"])).toBe(false);
  });
});

describe("strictly below me (the server's rule)", () => {
  const reg = { isSystem: false, keys: ["students.manage", "users.manage", "roles.manage", "audit.read", "leave.request"] };
  const dev = { isSystem: true, keys: [] };

  it("lets a role with less, all of it held, be set", () => {
    expect(whyNotGiven(["students.manage", "audit.read"], reg)).toBeNull();
    expect(aboveMe(role("r", { permissions: ["audit.read"] }), reg)).toBeNull();
  });
  it("refuses a role as strong as mine, even with a teacher's own pages added", () => {
    expect(whyNotGiven(["students.manage", "users.manage", "roles.manage", "audit.read", "material.manage"], reg)).toContain("stay below yours");
    expect(aboveMe(role("r", { permissions: reg.keys }), reg)).toContain("only someone above it");
  });
  it("refuses giving what I don't hold", () => {
    expect(whyNotGiven(["timetable.publish"], reg)).toContain("only give what you hold");
  });
  it("puts the developer above everyone, and nobody above the developer", () => {
    expect(whyNotGiven(reg.keys, dev)).toBeNull();
    expect(isBelow(dev, reg)).toBe(false);
    expect(aboveMe(role("dev", { isSystem: true }), reg)).not.toBeNull();
  });
  it("reads who I am from my role in the list", () => {
    expect(holderOf({ roleKey: "dev", keys: [] }, [role("dev", { isSystem: true })]).isSystem).toBe(true);
    expect(holderOf({ roleKey: "x", keys: ["a"] }, null)).toEqual({ isSystem: false, keys: ["a"] });
  });
});
