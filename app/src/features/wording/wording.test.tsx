import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { EditWordsButton } from "./EditWordsButton";
import { WordingList } from "./WordingList";
import { SKIP_SELECTOR, SKIP_TAGS, ATTRS, type Change } from "./match";

const src = (f: string) => readFileSync(join(__dirname, f), "utf8");

describe("the edit button", () => {
  it("is not drawn for someone who may not change words", () => {
    expect(renderToStaticMarkup(<EditWordsButton allowed={false} editing={false} onToggle={() => {}} />)).toBe("");
  });
  it("is drawn, and says so while editing, for someone who may", () => {
    expect(renderToStaticMarkup(<EditWordsButton allowed editing={false} onToggle={() => {}} />)).toContain("Edit words");
    expect(renderToStaticMarkup(<EditWordsButton allowed editing onToggle={() => {}} />)).toContain("Done");
  });
});

describe("the text layer writes plain text only", () => {
  const layer = src("layer.ts");
  it("never touches markup", () => {
    for (const bad of ["innerHTML", "outerHTML", "insertAdjacentHTML", "createContextualFragment", "DOMParser", "dangerouslySetInnerHTML"]) {
      expect(layer).not.toContain(bad);
      expect(src("WordBox.tsx")).not.toContain(bad);
    }
  });
  it("sets only the hidden mark and the three words attributes", () => {
    expect([...ATTRS]).toEqual(["placeholder", "title", "aria-label"]);
    const sets = [...layer.matchAll(/setAttribute\(\s*([^,)]+)/g)].map((m) => m[1].trim());
    expect(sets.sort()).toEqual(["HIDDEN_ATTR", "name"]);
  });
  it("leaves inputs, scripts, editable and marked areas alone", () => {
    for (const t of ["INPUT", "TEXTAREA", "SELECT", "SCRIPT", "STYLE"]) expect(SKIP_TAGS.has(t)).toBe(true);
    expect(SKIP_SELECTOR).toContain("[contenteditable]");
    expect(SKIP_SELECTOR).toContain("[data-ui-skip]");
  });
});

describe("the Words page list", () => {
  const rows: Change[] = [
    { id: "a", app: "office", place: "notices", original: "Post a notice", text: "New notice", hidden: false, version: 1 },
    { id: "b", app: "student", place: "*", original: "Welcome back", text: null, hidden: true, version: 2 },
  ];
  it("shows built words, new words or Hidden, and Put back for each", () => {
    const html = renderToStaticMarkup(<WordingList changes={rows} filter="all" onPutBack={() => {}} onChange={() => {}} />);
    expect(html).toContain("Post a notice");
    expect(html).toContain("New notice");
    expect(html).toContain("Hidden");
    expect(html).toContain("Every page");
    expect((html.match(/Put back/g) ?? []).length).toBe(2);
  });
  it("filters by app", () => {
    const html = renderToStaticMarkup(<WordingList changes={rows} filter="student" onPutBack={() => {}} onChange={() => {}} />);
    expect(html).toContain("Welcome back");
    expect(html).not.toContain("Post a notice");
  });
  it("says so when nothing was changed", () => {
    expect(renderToStaticMarkup(<WordingList changes={[]} filter="all" onPutBack={() => {}} onChange={() => {}} />)).toContain("No words changed yet");
  });
});
