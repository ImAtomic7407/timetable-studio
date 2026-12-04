import { describe, expect, it } from "vitest";
import { addPicked, attemptSignature, fileRefs, nextAttempt, renamePicked, savedRows, setCaption, type Picked } from "./picked";

const f = (name: string) => new File(["x"], name);

describe("the files a post names", () => {
  const saved = (id: string, caption = ""): Picked => ({ key: `s${id}`, fileId: id, name: `${id}.pdf`, sizeBytes: 10, kind: "pdf", from: "saved", caption, refusal: null, preview: null });

  it("lists them in the teacher's order, with captions, saved ones by fileId and new ones by uploadId", () => {
    let list = addPicked([saved("f1", "Old")], [f("b.pdf"), f("c.png")], "computer");
    list = setCaption(list, list[1].key, "Chapter 2");
    const refs = fileRefs(list, { [list[1].key]: "u2", [list[2].key]: "u3" });
    expect(refs).toEqual([
      { fileId: "f1", caption: "Old" },
      { uploadId: "u2", caption: "Chapter 2" },
      { uploadId: "u3", caption: "" },
    ]);
  });

  it("no files is an empty list, not a missing one", () => {
    expect(fileRefs([], {})).toEqual([]);
  });

  it("will not name a new file that was never uploaded", () => {
    const list = addPicked([], [f("a.pdf")], "computer");
    expect(() => fileRefs(list, {})).toThrow(/not uploaded/);
  });

  it("shows a post's own files as saved rows, so editing starts from what is there", () => {
    const rows = savedRows([{ id: "f1", name: "a.png", kind: "png", mimeType: "image/png", sizeBytes: 900, caption: "Board", hasPreview: true }]);
    expect(rows).toEqual([{ key: "f1", fileId: "f1", name: "a.png", savedName: "a.png", sizeBytes: 900, kind: "png", from: "saved", caption: "Board", refusal: null, preview: null }]);
  });

  it("sends a new name only for a file already on the post that was renamed; a new file is uploaded under its new name", () => {
    let list = savedRows([
      { id: "f1", name: "a.png", kind: "png", mimeType: "image/png", sizeBytes: 9, caption: "", hasPreview: false },
      { id: "f2", name: "b.pdf", kind: "pdf", mimeType: "application/pdf", sizeBytes: 9, caption: "", hasPreview: false },
    ]);
    list = addPicked(list, [f("c.pdf")], "computer");
    list = renamePicked(list, "f1", "Board");
    list = renamePicked(list, list[2].key, "Unit 3");
    expect(fileRefs(list, { [list[2].key]: "u3" })).toEqual([
      { fileId: "f1", caption: "", name: "Board.png" },
      { fileId: "f2", caption: "" },
      { uploadId: "u3", caption: "" },
    ]);
    expect(list[2].name).toBe("Unit 3.pdf");
  });
});

describe("one try of a post", () => {
  it("keeps its key while nothing changes, so a resend after a lost reply is the same post", () => {
    let n = 0;
    const make = () => `k${++n}`;
    const a = nextAttempt(null, "sig1", make);
    const b = nextAttempt(a, "sig1", make);
    expect(b).toBe(a);
    expect(n).toBe(1);
  });

  it("takes a new key as soon as anything in the form changed, so a changed file is never mistaken for the old one", () => {
    let n = 0;
    const make = () => `k${++n}`;
    const a = nextAttempt(null, "sig1", make);
    const b = nextAttempt(a, "sig2", make);
    expect(b.key).not.toBe(a.key);
    expect(b.sig).toBe("sig2");
  });

  it("describes a form by what is in it", () => {
    const list = addPicked([], [f("a.pdf")], "computer");
    const one = attemptSignature({ title: "T" }, list);
    expect(attemptSignature({ title: "T" }, list)).toBe(one);
    expect(attemptSignature({ title: "U" }, list)).not.toBe(one);
    expect(attemptSignature({ title: "T" }, setCaption(list, list[0].key, "x"))).not.toBe(one);
    expect(attemptSignature({ title: "T" }, [])).not.toBe(one);
  });
});
