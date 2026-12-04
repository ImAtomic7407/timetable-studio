import { describe, it, expect } from "vitest";
import {
  FILE_KINDS, FILE_ACCEPT, MAX_FILE_BYTES, MAX_FILES_PER_POST, MAX_CAPTION, MAX_PREVIEW_BYTES,
  kindOf, cleanFileName, refusalFor,
} from "../src";

describe("file kinds shared by the app and the server", () => {
  it("knows the limits the owner set", () => {
    expect(MAX_FILE_BYTES).toBe(25 * 1024 * 1024);
    expect(MAX_FILES_PER_POST).toBe(10);
    expect(MAX_CAPTION).toBe(200);
    expect(MAX_PREVIEW_BYTES).toBe(150 * 1024);
  });

  it("adds Markdown and WEBP, keeps anything a browser could run out", () => {
    expect(FILE_KINDS.md.mime).toBe("text/markdown; charset=utf-8");
    expect(FILE_KINDS.webp.mime).toBe("image/webp");
    expect(FILE_KINDS.webp.picture).toBe(true);
    expect(FILE_KINDS.pdf.picture).toBe(false);
    for (const bad of ["svg", "html", "htm", "js", "exe", "heic"]) expect(FILE_KINDS[bad]).toBeUndefined();
    expect(FILE_ACCEPT).toContain(".md");
    expect(FILE_ACCEPT).toContain(".webp");
    expect(FILE_ACCEPT).not.toContain(".svg");
    expect(FILE_ACCEPT).not.toContain(".html");
  });

  it("reads the kind from the name in any case", () => {
    expect(kindOf("Notes.MD")).toBe("md");
    expect(kindOf("photo.JPEG")).toBe("jpeg");
    expect(kindOf("archive.tar.exe")).toBeNull();
    expect(kindOf("noextension")).toBeNull();
  });

  it("cleans a name and refuses hidden, empty or pathy ones", () => {
    expect(cleanFileName("C:\\Users\\me\\Week 3.pdf")).toBe("Week 3.pdf");
    expect(cleanFileName("a/b/lab\u0007 sheet.docx")).toBe("lab sheet.docx");
    expect(() => cleanFileName("..\\x/.env")).toThrow();
    expect(() => cleanFileName("   ")).toThrow();
    expect(() => cleanFileName("x".repeat(147) + ".pdf")).toThrow(/too long/);
    expect(() => cleanFileName("run.exe")).toThrow(/not allowed/);
  });

  it("says why a file can't be added, before anything is sent", () => {
    expect(refusalFor("IMG_0042.heic", 10)).toBe("Save the photo as JPG first");
    expect(refusalFor("IMG_0042.HEIF", 10)).toBe("Save the photo as JPG first");
    expect(refusalFor("setup.exe", 10)).toMatch(/^That kind of file is not allowed\. Use one of: pdf/);
    expect(refusalFor("big.pdf", MAX_FILE_BYTES + 1)).toBe("The file is too big (25 MB at most)");
    expect(refusalFor("empty.txt", 0)).toBe("The file is empty");
    expect(refusalFor("fine.pdf", MAX_FILE_BYTES)).toBeNull();
  });
});
