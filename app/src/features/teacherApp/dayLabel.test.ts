import { describe, expect, it } from "vitest";
import { labelFor, type Item } from "./day";

const cls: Item = {
  kind: "class", n: 5, s: 13 * 60 + 5, e: 13 * 60 + 55, start: "13:05", end: "13:55",
  lesson: { sectionId: "bca-1-c", sectionName: "BCA 1st sem · C", subjectName: "Operating System Lab", roomName: "Computer Lab 2" },
  cover: null,
};
const evening = 18 * 60;

describe("label on a finished class", () => {
  it("says Taught only when the class's attendance was taken", () => {
    expect(labelFor(cls, evening, true)).toBe("Taught");
  });

  it("does not claim the class was taught when nothing shows it was (no attendance taken)", () => {
    expect(labelFor(cls, evening, false)).toBe("Ended");
    expect(labelFor(cls, evening)).toBe("Ended");
  });

  it("leaves free periods and classes still to come as they were", () => {
    expect(labelFor({ ...cls, kind: "free", lesson: null }, evening)).toBe("Done");
    expect(labelFor(cls, 13 * 60 + 10)).toBe("Now · 45 min left");
    expect(labelFor(cls, 12 * 60 + 30)).toBe("Starts in 35 min");
  });
});
