import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./app.css", import.meta.url), "utf8");

describe("tapping on a phone", () => {
  it("draws no blue box over what was tapped", () => {
    expect(css).toMatch(/html\{[^}]*-webkit-tap-highlight-color:transparent/);
  });
  it("still answers a press, on touch screens only", () => {
    expect(css).toMatch(/@media \(hover:none\)\{[^}]*:active/);
  });
});
