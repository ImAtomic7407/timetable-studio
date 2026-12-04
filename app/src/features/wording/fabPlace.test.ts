// The "Edit words" button floats bottom-left in the teacher and student apps, but in the office shell
// that corner is the account footer (name and sign-out), so there it moves to the right and lifts the toasts.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./wording.css", import.meta.url), "utf8").replace(/\s+/g, " ");

function rule(selector: string): string {
  const i = css.indexOf(selector + " {");
  expect(i, `${selector} missing`).toBeGreaterThan(-1);
  return css.slice(css.indexOf("{", i) + 1, css.indexOf("}", i));
}

describe("Edit words button placement", () => {
  it("stays clear of the office account footer by sitting on the right", () => {
    const r = rule("body:has(.shell) .wd-fab");
    expect(r).toMatch(/left: auto/);
    expect(r).toMatch(/right: max\(16px, env\(safe-area-inset-right/);
    expect(r).toMatch(/env\(safe-area-inset-bottom/);
  });

  it("lifts the office toasts above it instead of covering it", () => {
    expect(rule("body:has(.wd-fab) .toasts")).toMatch(/bottom: calc\(\d+px/);
  });
});
