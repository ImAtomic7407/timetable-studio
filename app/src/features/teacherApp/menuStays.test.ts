import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");

// The owner asked for the menu button to stay put: it used to slide away while scrolling
// down and only came back on the way up, so on a long page it seemed to be gone.
describe("teacher menu button", () => {
  it("does not hide while scrolling", () => {
    expect(read("./teacherApp.css")).not.toMatch(/menu-away/);
    expect(read("./TeacherApp.tsx")).not.toMatch(/menu-away|awayStep/);
  });
});
