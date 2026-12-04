import { describe, expect, it } from "vitest";
import { MAX_FILE_BYTES } from "@core";
import {
  addPicked, badgeOf, fromWords, readyToSend, removePicked, renamePicked, setCaption, setPreview, sizeText, splitName, type Picked,
} from "./picked";
import { makePreview, previewSize, type PreviewIo } from "./preview";

const f = (name: string, size = 100) => {
  const file = new File(["x"], name);
  Object.defineProperty(file, "size", { value: size });
  return file;
};
const many = (n: number) => Array.from({ length: n }, (_, i) => f(`p${i}.pdf`));

describe("adding files to the list", () => {
  it("takes 12 files as 10 fine and 2 refused", () => {
    const list = addPicked([], many(12), "computer");
    expect(list).toHaveLength(12);
    expect(list.slice(0, 10).every((p) => p.refusal === null)).toBe(true);
    expect(list.slice(10).map((p) => p.refusal)).toEqual(["Only 10 files per post", "Only 10 files per post"]);
  });

  it("counts what is already in the list", () => {
    const first = addPicked([], many(8), "phone");
    const next = addPicked(first, [f("a.pdf"), f("b.pdf"), f("c.pdf")], "phone");
    expect(next.filter((p) => p.refusal).map((p) => p.name)).toEqual(["c.pdf"]);
  });

  it("refuses a HEIC picture in plain words, on its own row", () => {
    const [p] = addPicked([], [f("IMG_1.heic")], "phone");
    expect(p.refusal).toBe("Save the photo as JPG first");
  });

  it("refuses a kind that is not allowed, an empty file and a big one", () => {
    const list = addPicked([], [f("run.exe"), f("a.pdf", 0), f("big.pdf", MAX_FILE_BYTES + 1), f("page.html")], "computer");
    expect(list.map((p) => p.refusal)).toEqual([
      expect.stringContaining("not allowed"), "The file is empty", expect.stringContaining("too big"), expect.stringContaining("not allowed"),
    ]);
  });

  it("keeps captions typed so far when more files come in", () => {
    let list = addPicked([], [f("a.pdf")], "computer");
    list = setCaption(list, list[0].key, "Chapter 1");
    list = addPicked(list, [f("b.pdf")], "drive");
    expect(list.map((p) => p.caption)).toEqual(["Chapter 1", ""]);
    expect(list.map((p) => p.from)).toEqual(["computer", "drive"]);
  });

  it("gives every row its own key and knows the kind", () => {
    const list = addPicked([], [f("Notes.MD"), f("Notes.MD")], "computer");
    expect(new Set(list.map((p) => p.key)).size).toBe(2);
    expect(list[0].kind).toBe("md");
    expect(list[0]).toMatchObject({ name: "Notes.MD", caption: "", preview: null, refusal: null });
  });

  it("lets a place opened up by removing a row go to the one that was over the limit", () => {
    const list = addPicked([], many(11), "computer");
    expect(list[10].refusal).toBe("Only 10 files per post");
    const after = removePicked(list, list[0].key);
    expect(after).toHaveLength(10);
    expect(after.every((p) => p.refusal === null)).toBe(true);
  });

  it("keeps a file's own refusal when others are removed", () => {
    const list = addPicked([], [f("a.pdf"), f("x.exe")], "computer");
    expect(removePicked(list, list[0].key)[0].refusal).toMatch(/not allowed/);
  });

  it("sets a preview on the right row only", () => {
    const list = addPicked([], [f("a.png"), f("b.png")], "computer");
    const blob = new Blob(["j"]);
    const next = setPreview(list, list[1].key, blob);
    expect(next.map((p) => p.preview)).toEqual([null, blob]);
    expect(setPreview(next, "nope", blob)).toEqual(next);
  });
});

describe("the hint under the list", () => {
  const saved: Picked = { key: "s", fileId: "f1", name: "old.pdf", sizeBytes: 10, kind: "pdf", from: "saved", caption: "", refusal: null, preview: null };

  it("tells the teacher to remove refused files first", () => {
    const list = addPicked([], [f("a.pdf"), f("x.exe")], "computer");
    expect(readyToSend(list, true)).toBe("Remove the files that can't be added");
    expect(readyToSend(list, false)).toBe("Remove the files that can't be added");
  });

  it("study material needs one file, homework does not", () => {
    expect(readyToSend([], true)).toBe("Add at least one file");
    expect(readyToSend([], false)).toBeNull();
  });

  it("is ready with good files, including a picture whose small copy could not be made", () => {
    const list = addPicked([], [f("board.jpg")], "phone");
    expect(list[0].preview).toBeNull();
    expect(readyToSend(list, true)).toBeNull();
    expect(readyToSend([saved], true)).toBeNull();
  });

  it("refuses a caption longer than 200 letters", () => {
    let list = addPicked([], [f("a.pdf")], "computer");
    list = setCaption(list, list[0].key, "x".repeat(201));
    expect(readyToSend(list, false)).toBe("A caption can have 200 letters at most");
  });
});

describe("words on a row", () => {
  it("names where a file came from", () => {
    expect(fromWords("phone")).toBe("This phone");
    expect(fromWords("computer")).toBe("This computer");
    expect(fromWords("drive")).toBe("Drive");
    expect(fromWords("saved")).toBe("Already added");
  });
  it("writes sizes people can read", () => {
    expect(sizeText(500)).toBe("500 B");
    expect(sizeText(2048)).toBe("2 KB");
    expect(sizeText(3 * 1024 * 1024)).toBe("3.0 MB");
    expect(sizeText(20 * 1024 * 1024)).toBe("20 MB");
  });
  it("shows the file's ending as its badge", () => {
    expect(badgeOf("pdf")).toBe("PDF");
    expect(badgeOf("")).toBe("FILE");
  });
});

describe("the small copy of a picture", () => {
  it("shrinks the longest side to 480 and never grows a small picture", () => {
    expect(previewSize(4000, 3000)).toEqual({ w: 480, h: 360 });
    expect(previewSize(3000, 4000)).toEqual({ w: 360, h: 480 });
    expect(previewSize(200, 100)).toEqual({ w: 200, h: 100 });
    expect(previewSize(10000, 1)).toEqual({ w: 480, h: 1 });
  });

  const io = (sizes: Record<number, number>, seen: number[] = []): PreviewIo => ({
    open: async () => ({
      w: 4000, h: 3000,
      encode: async (_w, _h, q) => { seen.push(q); return new Blob([new Uint8Array(sizes[q] ?? 1)]); },
      close: () => {},
    }),
  });

  it("makes nothing for a PDF", async () => {
    expect(await makePreview(f("a.pdf"), io({}))).toBeNull();
  });

  it("steps the quality down until the copy is small enough", async () => {
    const seen: number[] = [];
    const blob = await makePreview(f("a.jpg"), io({ 0.8: 400_000, 0.7: 300_000, 0.6: 100_000 }, seen));
    expect(blob?.size).toBe(100_000);
    expect(seen).toEqual([0.8, 0.7, 0.6]);
  });

  it("gives up when even the lowest quality is too big", async () => {
    expect(await makePreview(f("a.jpg"), io({ 0.8: 999_999, 0.7: 999_999, 0.6: 999_999, 0.5: 999_999 }))).toBeNull();
  });

  it("never throws: a picture that cannot be read has no small copy, the post still goes", async () => {
    const broken: PreviewIo = { open: async () => { throw new Error("bad image"); } };
    expect(await makePreview(f("a.png"), broken)).toBeNull();
    const noEncode: PreviewIo = { open: async () => ({ w: 10, h: 10, encode: async () => { throw new Error("canvas"); }, close: () => {} }) };
    expect(await makePreview(f("a.png"), noEncode)).toBeNull();
    const none: PreviewIo = { open: async () => ({ w: 10, h: 10, encode: async () => null, close: () => {} }) };
    expect(await makePreview(f("a.png"), none)).toBeNull();
  });

  it("returns null with no browser to draw in", async () => {
    expect(await makePreview(f("a.png"))).toBeNull();
  });
});

describe("renaming a picked file", () => {
  it("changes only the part before the ending, which stays as it was", () => {
    const list = addPicked([], [f("scan 001.pdf")], "computer");
    const next = renamePicked(list, list[0].key, "  Unit 3 notes ");
    expect(next[0].name).toBe("Unit 3 notes.pdf");
    expect(splitName("Unit 3 notes.pdf")).toEqual({ base: "Unit 3 notes", ext: "pdf" });
    expect(splitName("README")).toEqual({ base: "README", ext: "" });
  });

  it("ignores the same ending typed again, and will not change the type", () => {
    const list = addPicked([], [f("a.pdf")], "computer");
    expect(renamePicked(list, list[0].key, "Board.pdf")[0].name).toBe("Board.pdf");
    expect(renamePicked(list, list[0].key, "Board.jpg")[0].name).toBe("Board.jpg.pdf");
  });

  it("an empty name leaves the file as it was", () => {
    const list = addPicked([], [f("a.pdf")], "computer");
    expect(renamePicked(list, list[0].key, "   ")).toBe(list);
  });

  it("a name that is too long is refused on its row, like any other bad file", () => {
    const list = addPicked([], [f("a.pdf")], "computer");
    expect(renamePicked(list, list[0].key, "x".repeat(400))[0].refusal).toBeTruthy();
  });
});
