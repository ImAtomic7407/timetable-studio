import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  audienceText, canView, extOf, materialBody, materialPost, shareProblem, sizeText, titleFromFile, uploadQuery, withMaterial,
  type Material, type TeachingClass,
} from "./material";
import { addPicked, setCaption, type Picked } from "../files/picked";
import type { FileOut } from "../files/types";
import { ClassPicker, MaterialRow, ShareForm } from "./TeacherMaterial";
import { fileUrl } from "./teacherApi";

const klass = (id: string, name: string, subjects = ["Programming in C"]): TeachingClass => ({ id, name, year: 1, stream: "BCA", subjects });
const A = klass("a", "BCA 1st sem · A");
const B = klass("b", "BCA 1st sem · B", ["Maths", "Statistics"]);
const fo = (id: string, name: string, over: Partial<FileOut> = {}): FileOut => ({
  id, name, kind: name.split(".").pop()!, mimeType: name.endsWith(".pdf") ? "application/pdf" : "image/png", sizeBytes: 2048, caption: "", hasPreview: false, ...over,
});
const mat = (over: Partial<Material> = {}): Material => ({
  id: "m1", title: "Unit 1 notes", note: "", files: [fo("f1", "unit1.pdf")],
  classIds: ["a"], createdAt: "2026-10-01T09:00:00Z", updatedAt: "2026-10-01T09:00:00Z", ...over,
});
const picked = (...names: string[]): Picked[] => addPicked([], names.map((n) => new File(["x"], n)), "computer");

describe("small helpers", () => {
  it("reads a file's ending", () => {
    expect(extOf("Notes.PDF")).toBe("pdf");
    expect(extOf("README")).toBe("");
  });
  it("writes sizes people can read", () => {
    expect(sizeText(500)).toBe("500 B");
    expect(sizeText(2048)).toBe("2 KB");
    expect(sizeText(3 * 1024 * 1024)).toBe("3.0 MB");
    expect(sizeText(20 * 1024 * 1024)).toBe("20 MB");
  });
  it("starts the name from the file's own, without the ending", () => {
    expect(titleFromFile("Unit 1 notes.v2.pdf")).toBe("Unit 1 notes.v2");
    expect(titleFromFile("plain")).toBe("plain");
  });
  it("opens only pdfs and pictures in the browser", () => {
    expect(canView({ mimeType: "application/pdf" })).toBe(true);
    expect(canView({ mimeType: "image/png" })).toBe(true);
    expect(canView({ mimeType: "application/vnd.ms-powerpoint" })).toBe(false);
  });
});

describe("who can see it", () => {
  it("says 'All your classes' only when every class is chosen and there is more than one", () => {
    expect(audienceText(["a", "b"], [A, B])).toBe("All your classes");
    expect(audienceText(["a"], [A, B])).toBe("BCA 1st sem · A");
    expect(audienceText(["a"], [A])).toBe("BCA 1st sem · A");
    expect(audienceText(["b", "a"], [A, B, klass("c", "BCA 3rd sem")])).toBe("BCA 1st sem · B · BCA 1st sem · A");
  });
  it("names a class the teacher no longer teaches by the name the server sent, never hiding it", () => {
    expect(audienceText(["a", "gone"], [A, B], { gone: "BCA 5th sem · C" })).toBe("BCA 1st sem · A · BCA 5th sem · C");
    // An older kept copy has no names: the id is still better than leaving the class out.
    expect(audienceText(["a", "gone"], [A, B])).toBe("BCA 1st sem · A · gone");
  });
});

describe("the Share button", () => {
  const ok = { picked: picked("a.pdf"), title: "Notes", note: "", classIds: ["a"] };
  it("turns on only when a file, a class and sane text are there", () => {
    expect(shareProblem(ok)).toBeNull();
    expect(shareProblem({ ...ok, picked: [] })).toBe("Add at least one file");
    expect(shareProblem({ ...ok, picked: picked("a.pdf", "x.exe") })).toBe("Remove the files that can't be added");
    expect(shareProblem({ ...ok, classIds: [] })).toBe("Choose who can see it.");
    expect(shareProblem({ ...ok, title: "x".repeat(121) })).toMatch(/title is too long/);
    expect(shareProblem({ ...ok, note: "x".repeat(301) })).toMatch(/note is too long/);
  });
  it("still sends the file name, a trimmed name and the classes in the query of a post kept the old way", () => {
    const q = new URLSearchParams(uploadQuery({ fileName: "a b&c.pdf", title: "  Unit 1 ", note: "  ", classIds: ["a", "b"] }));
    expect(q.get("name")).toBe("a b&c.pdf");
    expect(q.get("title")).toBe("Unit 1");
    expect(q.has("note")).toBe(false);
    expect(q.get("classes")).toBe("a,b");
  });
});

describe("what a new post sends", () => {
  it("names the files in the teacher's order with their captions, and trims the texts", () => {
    let list = picked("a.pdf", "b.png");
    list = setCaption(list, list[1].key, "The board");
    const body = materialBody({ title: "  Unit 1 ", note: " read first ", classIds: ["a", "b"], picked: list }, [
      { uploadId: "u1", caption: "" }, { uploadId: "u2", caption: "The board" },
    ]);
    expect(body).toEqual({
      title: "Unit 1", note: "read first", classIds: ["a", "b"],
      files: [{ uploadId: "u1", caption: "" }, { uploadId: "u2", caption: "The board" }],
    });
  });
  it("takes the first file's name for the name when none is typed", () => {
    expect(materialBody({ title: "  ", note: "", classIds: ["a"], picked: picked("Unit 1 notes.pdf", "b.png") }, []).title).toBe("Unit 1 notes");
  });
});

describe("a post the phone keeps until it goes", () => {
  it("has the same texts and classes as a sent one, without file refs, and carries the files and the class words", () => {
    const list = picked("Unit 1 notes.pdf");
    const files = [{ blob: list[0].file as Blob, name: "Unit 1 notes.pdf", caption: "", preview: null }];
    const d = materialPost({ title: "  ", note: " read ", classIds: ["a", "b"], picked: list }, files, "BCA 1st sem · A, BCA 1st sem · B");
    expect(d).toEqual({ area: "material", label: "BCA 1st sem · A, BCA 1st sem · B", files, body: { title: "Unit 1 notes", note: "read", classIds: ["a", "b"] } });
    expect(d.body).not.toHaveProperty("files");
  });
});

describe("the list after a change", () => {
  it("puts a freshly changed item first and replaces rather than duplicates", () => {
    const old = mat({ id: "o", updatedAt: "2026-09-01T00:00:00Z" });
    const mid = mat({ id: "m", updatedAt: "2026-09-15T00:00:00Z" });
    const added = withMaterial([mid, old], mat({ id: "n", updatedAt: "2026-10-05T00:00:00Z" }));
    expect(added.map((x) => x.id)).toEqual(["n", "m", "o"]);
    const renamed = withMaterial(added, { ...old, title: "Renamed", updatedAt: "2026-10-06T00:00:00Z" });
    expect(renamed.map((x) => x.id)).toEqual(["o", "n", "m"]);
    expect(renamed).toHaveLength(3);
  });
});

describe("the screen", () => {
  const noop = () => {};
  const row = (m: Material, classes = [A, B]) => renderToStaticMarkup(<MaterialRow m={m} classes={classes} onChanged={noop} onRemoved={noop} say={noop} />);

  it("shows a shared post with its name, its file, audience and every action", () => {
    const html = row(mat({ note: "Read before Friday", classIds: ["a", "b"] }));
    expect(html).toContain("Unit 1 notes");
    expect(html).toContain("unit1.pdf");
    expect(html).toContain("2 KB");
    expect(html).toContain("shared ");
    expect(html).toContain("Read before Friday");
    expect(html).toContain("All your classes");
    for (const label of ["View", "Download", "Edit", "Delete"]) expect(html).toContain(label);
    expect(html).not.toContain("New file");
    expect(html).not.toContain("Replace");
  });
  it("lists every file of a post with its caption and counts them", () => {
    const html = row(mat({ files: [fo("f1", "unit1.pdf", { caption: "Chapter 1" }), fo("f2", "board.png"), fo("f3", "extra.pdf")] }));
    expect(html).toContain("3 files");
    for (const n of ["unit1.pdf", "board.png", "extra.pdf", "Chapter 1"]) expect(html).toContain(n);
  });
  it("a post with one file says nothing about a count", () => {
    expect(row(mat())).not.toMatch(/1 files?\b/);
  });
  it("an upload still waiting to go up can be opened or deleted, not changed", () => {
    const html = row(mat({ id: "outbox:abc" }));
    expect(html).toContain("Waiting to send");
    for (const label of [">View<", ">Download<", ">Delete<"]) expect(html).toContain(label);
    expect(html).not.toContain(">Edit<");
  });
  it("offers View only for files the browser can show", () => {
    expect(row(mat())).toContain(">View<");
    expect(row(mat({ files: [fo("f1", "a.doc", { mimeType: "application/msword" })] }))).not.toContain(">View<");
  });
  it("lists every class with its subjects, ticked as chosen, with an all-classes toggle", () => {
    const html = renderToStaticMarkup(<ClassPicker classes={[A, B]} value={["a"]} onChange={noop} legend="Who can see it" />);
    expect(html).toContain("Who can see it");
    expect(html).toContain("All my classes");
    expect(html).toContain("Maths, Statistics");
    expect(html.match(/checked=""/g)).toHaveLength(1);
  });
  it("skips the all-classes toggle for a teacher with one class", () => {
    expect(renderToStaticMarkup(<ClassPicker classes={[A]} value={[]} onChange={noop} legend="x" />)).not.toContain("All my classes");
  });
  it("starts the share form with the file list, the new labels and Share switched off", () => {
    const html = renderToStaticMarkup(<ShareForm classes={[A, B]} onShared={noop} />);
    expect(html).toContain("Drop files here or choose them");
    expect(html).toContain("<label>Title");
    expect(html).not.toContain("students see this");
    expect(html).toContain("<label>Note");
    expect(html).toContain("Who can see it");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Share<\/button>/);
  });
  it("uses plain college words only", () => {
    const html = row(mat()) + renderToStaticMarkup(<ShareForm classes={[A]} onShared={noop} />);
    expect(html).not.toMatch(/\b(pool|wall|solver|audience|upload)\b/i);
  });
});

describe("where a file of a post lives", () => {
  it("names the post and the file, and asks for the browser or the small copy only when wanted", () => {
    expect(fileUrl("materials", "m1", "f1")).toBe("/api/materials/mine/m1/files/f1");
    expect(fileUrl("materials", "m1", "f1", { inline: true })).toBe("/api/materials/mine/m1/files/f1?inline=1");
    expect(fileUrl("class-board", "h 1", "f/2", { preview: true })).toBe("/api/class-board/homework/h%201/files/f%2F2?preview=1");
  });
});
