import { describe, expect, it } from "vitest";
import { draftFiles, draftRows } from "./draftRows";
import { addPicked, setCaption, setPreview, type Picked } from "./picked";

const small = new Blob(["j"], { type: "image/jpeg" });

describe("picked rows into a post's files for the phone to keep", () => {
  it("takes the new files in order with their captions and small copies, and leaves out rows already on the post", () => {
    let list: Picked[] = [{ key: "s1", fileId: "f1", name: "old.pdf", sizeBytes: 5, kind: "pdf", from: "saved", caption: "Old", refusal: null, preview: null }];
    list = addPicked(list, [new File(["a"], "a.pdf", { type: "application/pdf" }), new File(["b"], "b.png", { type: "image/png" })], "phone");
    list = setCaption(list, list[1].key, "Chapter 1");
    list = setPreview(list, list[2].key, small);
    const out = draftFiles(list);
    expect(out.map((f) => [f.name, f.caption, f.preview])).toEqual([["a.pdf", "Chapter 1", null], ["b.png", "", small]]);
    expect(out[0].blob).toBe(list[1].file);
  });
});

describe("a kept post's files back into rows for the form (Change date)", () => {
  it("makes a new row for each, with its caption and small copy, keeping the order and the type", async () => {
    const rows = draftRows([
      { blob: new Blob(["sheet"], { type: "application/pdf" }), name: "sheet.pdf", caption: "Questions", preview: null },
      { blob: new Blob(["pic"], { type: "image/png" }), name: "p.png", caption: "", preview: small },
    ]);
    expect(rows.map((r) => [r.name, r.caption, r.kind, r.from, r.refusal])).toEqual([
      ["sheet.pdf", "Questions", "pdf", "phone", null], ["p.png", "", "png", "phone", null],
    ]);
    expect(rows[1].preview).toBe(small);
    expect(rows[0].file?.type).toBe("application/pdf");
    expect(await rows[0].file!.text()).toBe("sheet");
  });
  it("round trips with draftFiles", () => {
    const back = draftFiles(draftRows([{ blob: new Blob(["x"]), name: "a.pdf", caption: "c", preview: null }]));
    expect(back.map((f) => [f.name, f.caption])).toEqual([["a.pdf", "c"]]);
  });
});
