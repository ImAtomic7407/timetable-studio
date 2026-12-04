import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { FileList, pictureStack } from "./FileList";
import { PictureViewer } from "./PictureViewer";
import { swipeStep, viewerKey } from "./viewer";
import type { FileOut } from "./types";

const fo = (id: string, name: string, over: Partial<FileOut> = {}): FileOut => ({
  id, name, kind: name.split(".").pop()!, mimeType: name.endsWith(".pdf") ? "application/pdf" : "image/jpeg",
  sizeBytes: 2048, caption: "", hasPreview: false, ...over,
});
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;

const FILES = [
  fo("p1", "board.jpg", { hasPreview: true, caption: "The board after class" }),
  fo("p2", "scan.jpg", { hasPreview: false, caption: "Scanned page" }),
  fo("d1", "unit1.pdf", { caption: "Read first", sizeBytes: 204800 }),
];

describe("the files of a post as students see them", () => {
  const show = (urlFor = vi.fn((id: string) => `/x/${id}`), files = FILES) =>
    ({ urlFor, html: renderToStaticMarkup(<FileList files={files} urlFor={urlFor} onOpen={() => {}} />) });

  it("shows one preview for the picture that has one, and one line each for the other picture and the PDF", () => {
    const { html } = show();
    expect(count(html, /<img /g)).toBe(1);
    expect(count(html, /class="fl-line"/g)).toBe(2);
    expect(html).toContain('loading="lazy"');
  });

  it("shows every caption, and the names and sizes of the lines", () => {
    const t = text(show().html);
    for (const c of ["The board after class", "Scanned page", "Read first"]) expect(t).toContain(c);
    expect(t).toContain("scan.jpg");
    expect(t).toContain("unit1.pdf");
    expect(t).toContain("200 KB");
  });

  it("never asks for a small copy of a picture that has none", () => {
    const { urlFor } = show();
    const asked = urlFor.mock.calls.map((c) => c as unknown[]);
    expect(asked.length).toBeGreaterThan(0);
    for (const [id] of asked) expect(id).toBe("p1");
    expect(asked.some(([id]) => id === "p2")).toBe(false);
  });

  it("a picture whose small copy is still coming shows its badge in the place, not a broken picture", () => {
    const html = renderToStaticMarkup(<FileList files={[FILES[0]]} urlFor={() => null} onOpen={() => {}} />);
    expect(html).not.toContain("<img");
    expect(html).toContain("fl-wait");
  });

  it("a post with no files shows nothing", () => {
    expect(renderToStaticMarkup(<FileList files={[]} urlFor={() => null} onOpen={() => {}} />)).toBe("");
  });

  it("the picture viewer goes through every picture of the post in order, with and without a small copy", () => {
    expect(pictureStack(FILES).map((f) => f.id)).toEqual(["p1", "p2"]);
    // A kind the browser cannot draw is saved, not shown.
    expect(pictureStack([fo("h1", "photo.heic", { mimeType: "image/heic" }), FILES[0]]).map((f) => f.id)).toEqual(["p1"]);
  });

  it("a PDF line can be saved as well as opened; a plain file line only saved", () => {
    const html = renderToStaticMarkup(<FileList files={[FILES[2], fo("z1", "data.zip", { mimeType: "application/zip" })]} urlFor={() => null} onOpen={() => {}} />);
    expect(html).toContain('aria-label="Save unit1.pdf"');
    expect(html).not.toContain('aria-label="Save data.zip"');
  });

  it("says nothing about files being offline, synced or from a server", () => {
    expect(text(show().html)).not.toMatch(/offline|sync|server|connection/i);
  });
});

describe("the picture viewer", () => {
  const pics = [FILES[0], FILES[1]];
  const html = renderToStaticMarkup(<PictureViewer pictures={pics} index={1} src={(id) => `/full/${id}`} onIndex={() => {}} onClose={() => {}} />);

  it("shows the picture in full with its caption, where it is in the post and a way to close", () => {
    expect(html).toContain('src="/full/p2"');
    expect(html).toContain('role="dialog"');
    const t = text(html);
    expect(t).toContain("Scanned page");
    expect(t).toContain("2 of 2");
    expect(html).toContain('aria-label="Close"');
    expect(html).toContain('aria-label="Previous picture"');
  });

  it("lets the open picture be saved, through the post's own save", () => {
    const withSave = renderToStaticMarkup(<PictureViewer pictures={pics} index={1} src={(id) => `/full/${id}`} onIndex={() => {}} onClose={() => {}} onSave={() => {}} />);
    expect(withSave).toContain('aria-label="Save scan.jpg"');
    expect(html).not.toContain('aria-label="Save');
  });

  it("until the picture arrives shows a waiting line, not a broken picture", () => {
    const wait = renderToStaticMarkup(<PictureViewer pictures={pics} index={0} src={() => null} onIndex={() => {}} onClose={() => {}} />);
    expect(wait).not.toContain("<img");
    expect(text(wait)).toContain("Opening");
  });
});

describe("keys and swipes in the picture viewer", () => {
  it("arrows step, Escape closes, other keys do nothing, and the ends do not wrap", () => {
    expect(viewerKey("ArrowRight", 0, 3)).toEqual({ go: 1 });
    expect(viewerKey("ArrowLeft", 2, 3)).toEqual({ go: 1 });
    expect(viewerKey("ArrowLeft", 0, 3)).toBeNull();
    expect(viewerKey("ArrowRight", 2, 3)).toBeNull();
    expect(viewerKey("Escape", 1, 3)).toEqual({ close: true });
    expect(viewerKey("a", 1, 3)).toBeNull();
  });
  it("a long sideways swipe steps (left shows the next), a short or mostly downward one does not", () => {
    expect(swipeStep(-90, 5, 0, 3)).toBe(1);
    expect(swipeStep(90, 5, 2, 3)).toBe(1);
    expect(swipeStep(-20, 0, 0, 3)).toBe(0);
    expect(swipeStep(-90, 120, 0, 3)).toBe(0);
    expect(swipeStep(90, 0, 0, 3)).toBe(0);
    expect(swipeStep(-90, 0, 2, 3)).toBe(2);
  });
});
