import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ToBox } from "./ToBox";
import { emptyDraft, type Targets } from "./noticeBoard";

const TARGETS: Targets = {
  streams: [{ id: "s-bca", name: "BCA", code: "BCA" }],
  classes: [{ id: "c-a", name: "BCA 1st sem · A", streamId: "s-bca", year: 1 }],
};

describe("the To box", () => {
  it("shows each choice as a chip with its own remove button, then the typing box", () => {
    const draft = {
      ...emptyDraft(), classIds: ["c-a"],
      people: [{ kind: "teacher" as const, id: "u-rohan", name: "Rohan" }, { kind: "student" as const, id: "st-asha", name: "Asha Kumari (26BCA001)" }],
    };
    const html = renderToStaticMarkup(<ToBox draft={draft} targets={TARGETS} onChange={() => {}} />);
    const chips = [...html.matchAll(/aria-label="Remove ([^"]+)"/g)].map((m) => m[1]);
    expect(chips).toEqual(["BCA 1st sem · A", "Asha Kumari (26BCA001)", "Rohan"]);
    expect(html).toMatch(/<label[^>]*for="[^"]+"[^>]*>To<\/label>/);
    expect(html).toMatch(/role="combobox"[^>]*aria-expanded="false"/);
    expect(html).not.toContain('role="listbox"');
  });

  it("asks for a choice when nothing is chosen, and locks while saving", () => {
    const html = renderToStaticMarkup(<ToBox draft={emptyDraft()} targets={TARGETS} onChange={() => {}} disabled />);
    expect(html).toContain('placeholder="All students, a class, a student or a teacher"');
    expect(html.match(/<input[^>]*role="combobox"[^>]*>/)?.[0]).toContain('disabled=""');
  });
});
