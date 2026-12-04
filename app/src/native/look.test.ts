import { describe, expect, it } from "vitest";
import { launchColour, parseColour, seenColour } from "./look";

describe("colour the phone opens in", () => {
  it("keeps a plain #rrggbb page colour", () => {
    expect(launchColour(" #F6F1E7 ")).toBe("#f6f1e7");
  });

  it("ignores anything else, so a bad value never reaches the phone's settings", () => {
    for (const bad of ["", "red", "#fff", "#12345678", "rgb(1,2,3)", "#12345g", "var(--bg)"]) {
      expect(launchColour(bad)).toBeNull();
    }
  });
});

describe("colours of the strips above and below the page", () => {
  it("reads both forms a browser gives a background in", () => {
    expect(parseColour("rgb(246, 241, 231)")).toEqual([246, 241, 231, 1]);
    expect(parseColour("rgba(0, 0, 0, 0.5)")).toEqual([0, 0, 0, 0.5]);
    expect(parseColour("color(srgb 1 0.5 0 / 0.25)")).toEqual([255, 127.5, 0, 0.25]);
    expect(parseColour("transparent")).toEqual([0, 0, 0, 0]);
    for (const bad of ["", "red", "var(--bg)", "oklch(0.5 0.1 20)", "rgb(1, 2)", "rgb(a, b, c)"]) expect(parseColour(bad)).toBeNull();
  });
  it("is the first solid background outward, with see-through ones laid over it", () => {
    expect(seenColour(["rgba(0, 0, 0, 0)", "rgb(255, 252, 245)", "rgb(0, 0, 0)"])).toBe("#fffcf5");
    expect(seenColour(["rgba(0, 0, 0, 0.5)", "rgb(255, 255, 255)"])).toBe("#808080");
  });
  it("gives nothing when no layer is solid, so the page colour is used", () => {
    expect(seenColour(["rgba(0, 0, 0, 0)", "transparent"])).toBeNull();
    expect(seenColour([])).toBeNull();
  });
  it("only ever hands the phone a plain #rrggbb colour", () => {
    const out = seenColour(["color(srgb 2 -1 0.5)"]);
    expect(out && launchColour(out)).toBe("#ff0080");
  });
});
