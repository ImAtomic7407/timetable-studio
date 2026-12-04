import { describe, expect, it } from "vitest";
import { buildIndex, decide, lookup, saveBody, scopePlace, squeeze, type Change } from "./match";

const ch = (o: Partial<Change> & { original: string }): Change => ({
  id: Math.random().toString(36).slice(2), app: "office", place: "*", text: "x", hidden: false, version: 1, ...o,
});

describe("squeeze", () => {
  it("trims and collapses whitespace", () => {
    expect(squeeze("  Hello \n  there\t you ")).toBe("Hello there you");
  });
});

describe("lookup", () => {
  const index = buildIndex([
    ch({ app: "office", place: "*", original: "Save", text: "Keep" }),
    ch({ app: "office", place: "leave", original: "Save", text: "Send" }),
    ch({ app: "teacher", place: "*", original: "Save", text: "Teacher save" }),
  ]);
  it("a page's own change beats the every-page one", () => {
    expect(lookup(index, "office", "leave", "Save")?.text).toBe("Send");
    expect(lookup(index, "office", "rooms", "Save")?.text).toBe("Keep");
  });
  it("never crosses apps", () => {
    expect(lookup(index, "student", "today", "Save")).toBeNull();
    expect(lookup(index, "teacher", "today", " Save ")?.text).toBe("Teacher save");
  });
  it("matches with squeezed whitespace", () => {
    const i = buildIndex([ch({ original: "Mark   attendance", text: "Mark" })]);
    expect(lookup(i, "office", "x", "Mark\n attendance")?.text).toBe("Mark");
  });
  it("finds nothing without an index", () => {
    expect(lookup(null, "office", "x", "Save")).toBeNull();
  });
});

describe("decide", () => {
  const index = buildIndex([
    ch({ original: "Notice board", text: "Notices" }),
    ch({ original: "Intro line", text: null, hidden: true }),
    ch({ original: "Bold", text: "<b>x</b>" }),
  ]);
  it("keeps the whitespace around the node", () => {
    expect(decide("\n  Notice board  ", "office", "p", index)).toEqual({ kind: "text", value: "\n  Notices  " });
  });
  it("leaves unchanged text alone", () => {
    expect(decide("Other", "office", "p", index)).toEqual({ kind: "same" });
    expect(decide("   ", "office", "p", index)).toEqual({ kind: "same" });
  });
  it("hides a hidden line", () => {
    expect(decide("Intro line", "office", "p", index)).toEqual({ kind: "hide" });
  });
  it("hands markup back as literal text, never as markup", () => {
    expect(decide("Bold", "office", "p", index)).toEqual({ kind: "text", value: "<b>x</b>" });
  });
});

describe("what the box sends", () => {
  it("scope picks the place", () => {
    expect(scopePlace("page", "leave")).toBe("leave");
    expect(scopePlace("every", "leave")).toBe("*");
  });
  it("a new change carries no version", () => {
    expect(saveBody({ app: "office", place: "leave", original: "A", text: "B", hidden: false, existing: null }))
      .toEqual({ app: "office", place: "leave", original: "A", text: "B", hidden: false });
  });
  it("a change that exists carries its version", () => {
    const e = ch({ app: "office", place: "leave", original: "A", version: 4 });
    expect(saveBody({ app: "office", place: "leave", original: "A", text: "B", hidden: false, existing: e }).version).toBe(4);
  });
  it("hide sends no words", () => {
    expect(saveBody({ app: "office", place: "*", original: "A", text: "ignored", hidden: true, existing: null }))
      .toEqual({ app: "office", place: "*", original: "A", text: null, hidden: true });
  });
});
