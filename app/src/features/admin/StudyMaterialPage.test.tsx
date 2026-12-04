import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { SharedTable, type Shared } from "./StudyMaterialPage";
import type { FileOut } from "../files/types";

const fo = (id: string, name: string, sizeBytes = 2048, caption = ""): FileOut => ({
  id, name, kind: name.split(".").pop()!, mimeType: "application/octet-stream", sizeBytes, caption, hasPreview: false,
});
const row = (over: Partial<Shared> = {}): Shared => ({
  id: "m1", title: "Unit 1", note: "", files: [fo("f1", "unit1.pdf", 204800)], ownerName: "Ms. Sara",
  classNames: ["BCA 1st sem · A"], classIds: ["a"], createdAt: "2026-10-01T09:00:00Z", updatedAt: "2026-10-01T09:00:00Z", ...over,
});
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("the list of shared study material in the office", () => {
  it("a post with three files says '3 files' and names each of them", () => {
    const t = text(renderToStaticMarkup(
      <SharedTable items={[row({ files: [fo("a", "unit1.pdf"), fo("b", "board.png"), fo("c", "extra.docx")] })]} />,
    ));
    expect(t).toContain("3 files");
    for (const n of ["unit1.pdf", "board.png", "extra.docx"]) expect(t).toContain(n);
  });

  it("a post with one file shows its name and size and no count", () => {
    const t = text(renderToStaticMarkup(<SharedTable items={[row()]} />));
    expect(t).toContain("unit1.pdf");
    expect(t).toContain("200 KB");
    expect(t).not.toMatch(/1 files?\b/);
  });

  it("still shows who shared it and for which classes", () => {
    const t = text(renderToStaticMarkup(<SharedTable items={[row()]} />));
    expect(t).toContain("Ms. Sara");
    expect(t).toContain("BCA 1st sem · A");
  });
});
