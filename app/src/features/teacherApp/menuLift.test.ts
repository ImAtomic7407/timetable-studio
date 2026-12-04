// The floating menu button sits in one fixed corner on every page and lifts only on
// Messages (above the send box). Tabs left open stay mounted but hidden, so the lift
// must follow the open tab, never "a composer exists somewhere in the page".
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./teacherApp.css", import.meta.url), "utf8");
const tsx = readFileSync(new URL("./TeacherApp.tsx", import.meta.url), "utf8");

describe("menu button lift", () => {
  it("is never decided by a composer that may be mounted but hidden", () => {
    expect(css).not.toMatch(/:has\(\s*\.composer/);
  });
  it("has a lift rule keyed to the root class set from the open tab", () => {
    expect(css).toMatch(/\.tapp\.narrow\.menu-lift \.drop\s*\{[^}]*bottom:\s*calc\(92px/);
    expect(tsx).toMatch(/tab === "messages" \? " menu-lift"/);
  });
  it("puts no inline style on the button", () => {
    expect(tsx).not.toMatch(/<nav className="drop"[^>]*style=/);
  });
});
