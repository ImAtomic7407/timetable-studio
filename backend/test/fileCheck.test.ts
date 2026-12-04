import { describe, expect, it } from "vitest";
import { checkContent, isJpeg } from "../src/services/fileCheck.js";

const b = (...parts: (string | number[])[]) =>
  Buffer.concat(parts.map((p) => (typeof p === "string" ? Buffer.from(p, "latin1") : Buffer.from(p))));

const PNG = b([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], "rest");
const JPEG = b([0xff, 0xd8, 0xff, 0xe0], "JFIF");
const WEBP = b("RIFF", [0x10, 0, 0, 0], "WEBPVP8 ");
const ZIP = b("PK", [3, 4], "word/document.xml");
const EMPTY_ZIP = b("PK", [5, 6], [0, 0, 0, 0]);
const OLE = b([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], "rest");
const EXE = b("MZ", [0x90, 0], "This program cannot be run in DOS mode");

describe("the server checks what a file really is", () => {
  it("lets real files of each kind through", () => {
    expect(() => checkContent("notes.pdf", b("%PDF-1.7 ..."))).not.toThrow();
    expect(() => checkContent("odd.pdf", b(" ".repeat(500), "%PDF-1.4"))).not.toThrow();
    expect(() => checkContent("board.png", PNG)).not.toThrow();
    expect(() => checkContent("board.jpg", JPEG)).not.toThrow();
    expect(() => checkContent("board.JPEG", JPEG)).not.toThrow();
    expect(() => checkContent("board.webp", WEBP)).not.toThrow();
    for (const n of ["a.docx", "a.xlsx", "a.pptx", "a.zip"]) expect(() => checkContent(n, ZIP)).not.toThrow();
    expect(() => checkContent("a.zip", EMPTY_ZIP)).not.toThrow();
    for (const n of ["a.doc", "a.xls", "a.ppt"]) expect(() => checkContent(n, OLE)).not.toThrow();
    expect(() => checkContent("a.txt", b("plain words\n"))).not.toThrow();
    expect(() => checkContent("a.md", b("# Unit 3\n- stacks"))).not.toThrow();
    // Saved by Excel on Windows: byte 0x92 is a curly apostrophe there, not UTF-8. Still fine.
    expect(() => checkContent("marks.csv", b("name,mark\nO", [0x92], "Brien,7\n"))).not.toThrow();
  });

  it("refuses a file whose bytes disagree with its name", () => {
    expect(() => checkContent("notes.pdf", EXE)).toThrow("This file is not really a PDF");
    expect(() => checkContent("late.pdf", b(" ".repeat(1100), "%PDF-1.4"))).toThrow(/not really a PDF/);
    expect(() => checkContent("board.png", b("<html><script>alert(1)</script>"))).toThrow(/not really a PNG picture/);
    expect(() => checkContent("board.jpg", PNG)).toThrow(/not really a JPG picture/);
    expect(() => checkContent("a.webp", b("RIFF", [0, 0, 0, 0], "WAVEfmt "))).toThrow(/not really/);
    expect(() => checkContent("a.doc", ZIP)).toThrow(/not really a Word file/);
    expect(() => checkContent("a.docx", OLE)).toThrow(/not really a Word file/);
    expect(() => checkContent("a.docx", EMPTY_ZIP)).toThrow(/not really/);
    expect(() => checkContent("a.txt", b("text", [0], "more"))).toThrow(/not really a text file/);
    expect(() => checkContent("a.csv", EXE)).toThrow(/not really a CSV file/);
  });

  it("refuses names it does not allow at all", () => {
    expect(() => checkContent("page.html", b("<html>"))).toThrow(/not allowed/);
    expect(() => checkContent("pic.svg", b("<svg>"))).toThrow(/not allowed/);
    expect(() => checkContent("photo.heic", b("...."))).toThrow("Save the photo as JPG first");
  });

  it("checks that a preview is a JPEG", () => {
    expect(isJpeg(JPEG)).toBe(true);
    expect(isJpeg(PNG)).toBe(false);
    expect(isJpeg(Buffer.alloc(0))).toBe(false);
  });
});
