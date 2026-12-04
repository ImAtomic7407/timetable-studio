import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { byGroup, flatOrder, isSearchKey, plain, rank, step, wantsFind, type Hit } from "./search";
import { SearchPalette } from "./SearchPalette";

const H = (id: string, label: string, group = "Pages", words?: string[], sub?: string): Hit => ({ id, label, group, words, sub });
const list = [
  H("page:students", "Students", "Pages", ["student list", "roll no"]),
  H("page:sections", "Sections", "Pages", ["classroom", "class"]),
  H("page:rooms", "Rooms", "Pages", ["classroom", "lab"]),
  H("page:substitutions", "Substitutions", "Pages", ["cover", "stand in"]),
  H("teacher:1", "Sara Kumari", "Teachers", ["teacher"], "Computer Science"),
  H("teacher:2", "Anil Sinha", "Teachers", ["teacher"]),
];

describe("search ranking", () => {
  it("lists the first ones as suggestions when nothing is typed", () => {
    expect(rank(list, "", 3).map((h) => h.id)).toEqual(["page:students", "page:sections", "page:rooms"]);
  });
  it("finds a page by another word people use", () => {
    expect(rank(list, "student list")[0].id).toBe("page:students");
    expect(rank(list, "cover").map((h) => h.id)).toEqual(["page:substitutions"]);
    expect(rank(list, "classroom").map((h) => h.id)).toEqual(["page:sections", "page:rooms"]);
  });
  it("puts a name that starts with the text before one that only contains it", () => {
    expect(rank(list, "s")[0].id).toBe("page:students");
    expect(rank(list, "sin").map((h) => h.id)).toEqual(["teacher:2"]);
  });
  it("needs every typed word to fit", () => {
    expect(rank(list, "sara kumari").map((h) => h.id)).toEqual(["teacher:1"]);
    expect(rank(list, "sara anil")).toEqual([]);
  });
  it("matches the second line and ignores case and accents", () => {
    expect(rank(list, "COMPUTER")[0].id).toBe("teacher:1");
    expect(plain("  Café   Hall ")).toBe("cafe hall");
  });
  it("finds nothing for a word nowhere", () => {
    expect(rank(list, "zebra")).toEqual([]);
  });
});

describe("search list", () => {
  it("groups in the order the headings first appear", () => {
    const g = byGroup([list[4], list[0], list[5]]);
    expect(g.map(([k, v]) => [k, v.length])).toEqual([["Teachers", 2], ["Pages", 1]]);
    expect(flatOrder([list[4], list[0], list[5]]).map((h) => h.id)).toEqual(["teacher:1", "teacher:2", "page:students"]);
  });
  it("arrow keys wrap round", () => {
    expect(step(-1, 3, "ArrowDown")).toBe(0);
    expect(step(2, 3, "ArrowDown")).toBe(0);
    expect(step(0, 3, "ArrowUp")).toBe(2);
    expect(step(1, 3, "End")).toBe(2);
    expect(step(0, 0, "ArrowDown")).toBe(-1);
  });
  it("opens on Ctrl+K or ⌘K only", () => {
    const k = { key: "k", ctrlKey: false, metaKey: false, altKey: false };
    expect(isSearchKey({ ...k, ctrlKey: true })).toBe(true);
    expect(isSearchKey({ ...k, metaKey: true, key: "K" })).toBe(true);
    expect(isSearchKey(k)).toBe(false);
    expect(isSearchKey({ ...k, ctrlKey: true, altKey: true })).toBe(false);
    expect(isSearchKey({ ...k, ctrlKey: true, shiftKey: true })).toBe(false);
  });
  it("asks the server only from two letters", () => {
    expect(wantsFind("a")).toBe(false);
    expect(wantsFind(" ab ")).toBe(true);
  });
});

describe("search box", () => {
  it("is a named dialog with a combobox tied to its list, closed by a tap outside", () => {
    const html = renderToStaticMarkup(createElement(SearchPalette, { open: false, onClose: () => {}, items: list, onPick: () => {} }));
    expect(html).toMatch(/^<dialog class="search" aria-labelledby="[^"]+" closedby="any">/);
    expect(html).not.toMatch(/role="dialog"|aria-modal/);
    const listId = html.match(/role="listbox"[^>]*/)?.[0] ?? "";
    const controls = html.match(/aria-controls="([^"]+)"/)?.[1];
    expect(controls && html.includes(`id="${controls}" role="listbox"`)).toBe(true);
    expect(listId).toContain("Results");
    expect(html).toContain('role="combobox"');
    expect(html).toContain("<button");
    expect(html.match(/role="option"/g)?.length).toBe(list.length);
    expect(html).toContain('aria-selected="true"');
  });
});
