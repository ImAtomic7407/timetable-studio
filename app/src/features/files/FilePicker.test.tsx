import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const flags = vi.hoisted(() => ({ phone: false }));
vi.mock("../../native/platform", () => ({
  isNative: () => flags.phone, keepsCopy: () => flags.phone, usesCopy: () => flags.phone,
}));

import { FilePicker, RenameField, usesAddButton } from "./FilePicker";
import { addPicked, badgeTone, setPreview, type Picked } from "./picked";

const f = (name: string, size = 100) => {
  const file = new File(["x"], name);
  Object.defineProperty(file, "size", { value: size });
  return file;
};
const html = (value: Picked[], over: Partial<{ needOne: boolean; driveEnabled: boolean }> = {}) =>
  renderToStaticMarkup(<FilePicker value={value} onChange={() => {}} needOne={over.needOne ?? true} driveEnabled={over.driveEnabled ?? true} />);

describe("FilePicker on a phone", () => {
  it("has an Add files button and no drop area or Google Drive button", () => {
    flags.phone = true;
    const out = html([]);
    expect(usesAddButton()).toBe(true);
    expect(out).toContain("Add files");
    expect(out).not.toContain("Drop files here");
    expect(out).not.toContain("Google Drive");
    expect(out).not.toContain("Choose files");
  });
});

describe("FilePicker on a computer", () => {
  it("has the drop area with Choose files, and Google Drive only when it is switched on", () => {
    flags.phone = false;
    expect(usesAddButton()).toBe(false);
    const on = html([]);
    expect(on).toContain("Drop files here or choose them");
    expect(on).toContain("Choose files");
    expect(on).toContain("Google Drive");
    expect(on).not.toContain("Add files");
    expect(html([], { driveEnabled: false })).not.toContain("Google Drive");
  });

  it("the file input takes only the allowed kinds, several at once", () => {
    const out = html([]);
    expect(out).toMatch(/<input[^>]*type="file"[^>]*multiple/);
    expect(out).toContain(".pdf");
    expect(out).not.toContain(".svg");
    expect(out).not.toContain(".html");
  });

  it("lists each row with its name, size, where it came from and a caption box", () => {
    let list = addPicked([], [f("notes.pdf", 2048)], "computer");
    list = addPicked(list, [f("board.png", 3 * 1024 * 1024)], "drive");
    const out = html(list);
    expect(out).toContain("notes.pdf");
    expect(out).toContain("2 KB");
    expect(out).toContain("This computer");
    expect(out).toContain("Drive");
    expect(out).toContain('placeholder="Caption (optional)"');
    expect(out).toContain("2 of 10");
    expect(out).toContain('aria-label="Remove notes.pdf"');
  });

  it("shows a refused row's reason on that row, in the warning style", () => {
    const out = html(addPicked([], [f("IMG_1.heic"), f("a.pdf")], "phone"));
    expect(out).toContain("Save the photo as JPG first");
    expect(out).toContain("fp-refused");
    expect((out.match(/fp-refused/g) ?? []).length).toBe(1);
    expect(out).toContain("1 of 10");
  });

  it("a picture whose small copy could not be made shows its kind badge, and still counts", () => {
    const list = addPicked([], [f("board.jpg")], "computer");
    expect(list[0].preview).toBeNull();
    const out = html(list);
    expect(out).toContain("JPG");
    expect(out).not.toContain("<img");
    expect(out).not.toContain("fp-refused");
  });

  it("a saved row (editing) shows its badge and where it came from, with no refusal", () => {
    const saved: Picked = { key: "s", fileId: "f1", name: "old.pdf", sizeBytes: 5000, kind: "pdf", from: "saved", caption: "Chapter 1", refusal: null, preview: null };
    const out = html([saved]);
    expect(out).toContain("old.pdf");
    expect(out).toContain("Already added");
    expect(out).toContain('value="Chapter 1"');
  });

  it("with ten good files the add buttons are gone", () => {
    const ten = addPicked([], Array.from({ length: 10 }, (_, i) => f(`p${i}.pdf`)), "computer");
    const out = html(ten);
    expect(out).toContain("10 of 10");
    expect(out).not.toContain("Choose files");
    expect(out).not.toContain("Google Drive");
  });

  it("a preview that exists is only drawn in the browser; the list itself stays plain markup", () => {
    const list = setPreview(addPicked([], [f("a.png")], "computer"), "x", new Blob(["j"]));
    expect(html(list)).toContain("PNG");
  });
});

describe("renaming a file on its row", () => {
  it("every row has a small Rename button next to Remove, top right", () => {
    flags.phone = false;
    const out = html(addPicked([], [f("notes.pdf"), f("IMG_1.heic")], "computer"));
    expect(out).toContain('aria-label="Rename notes.pdf"');
    expect(out).toMatch(/<div class="fp-acts">\s*<button[^>]*class="fp-icon fp-rename"[^>]*aria-label="Rename notes\.pdf"[\s\S]*?class="fp-icon fp-remove"/);
  });

  it("the rename box holds the name without its ending, which is shown fixed after it", () => {
    const out = renderToStaticMarkup(<RenameField name="scan 001.pdf" onDone={() => {}} />);
    expect(out).toContain('value="scan 001"');
    expect(out).toContain('aria-label="New name for scan 001.pdf"');
    expect(out).toMatch(/<span class="fp-ext"[^>]*>\.pdf<\/span>/);
  });

  it("a file with no ending gets no ending shown", () => {
    expect(renderToStaticMarkup(<RenameField name="README" onDone={() => {}} />)).not.toContain("fp-ext");
  });
});

describe("badge colours", () => {
  it("name a tone for each family of files", () => {
    expect(badgeTone("pdf")).toBe("pdf");
    expect(badgeTone("png")).toBe("img");
    expect(badgeTone("docx")).toBe("doc");
    expect(badgeTone("xlsx")).toBe("doc");
    expect(badgeTone("zip")).toBe("other");
    expect(badgeTone("")).toBe("other");
  });
});
