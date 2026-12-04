import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { downloadName, exportMimeFor, pickedToFile, PICKER_MIME_TYPES, type Fetcher } from "./fetchFiles";

const TOKEN = "ya29.test-token";
const ID = "1AbCdEfGhIjKlMnOpQrStUv";

type Call = { url: string; init: RequestInit };
function fakeFetch(reply: () => Response) {
  const calls: Call[] = [];
  const f: Fetcher = async (url, init) => {
    calls.push({ url: String(url), init: init ?? {} });
    return reply();
  };
  return { f, calls };
}
const bytes = (n: number, headers: Record<string, string> = {}) => () => new Response(new Uint8Array(n), { status: 200, headers });

describe("Google's own files become PDFs", () => {
  it("Docs, Sheets and Slides are exported as PDF; other Google kinds are not offered", () => {
    expect(exportMimeFor("application/vnd.google-apps.document")).toBe("application/pdf");
    expect(exportMimeFor("application/vnd.google-apps.spreadsheet")).toBe("application/pdf");
    expect(exportMimeFor("application/vnd.google-apps.presentation")).toBe("application/pdf");
    expect(exportMimeFor("application/vnd.google-apps.folder")).toBeNull();
    expect(exportMimeFor("application/pdf")).toBeNull();
    expect(PICKER_MIME_TYPES).toContain("application/vnd.google-apps.document");
    expect(PICKER_MIME_TYPES).toContain("application/pdf");
    expect(PICKER_MIME_TYPES).toContain("image/jpeg");
    expect(PICKER_MIME_TYPES.join(",")).not.toMatch(/folder|text\/html|svg|javascript|google-apps\.form|charset/);
  });

  it("names an export .pdf, once", () => {
    expect(downloadName("Week 3 notes", "application/vnd.google-apps.document")).toBe("Week 3 notes.pdf");
    expect(downloadName("Marks.pdf", "application/vnd.google-apps.spreadsheet")).toBe("Marks.pdf");
    expect(downloadName("photo.jpg", "image/jpeg")).toBe("photo.jpg");
  });
});

describe("a picked file is fetched in this tab, with the token going only to Google", () => {
  it("downloads a normal file from Google's file address with the token, and no cookies or referrer", async () => {
    const { f, calls } = fakeFetch(bytes(2048));
    const out = await pickedToFile({ id: ID, name: "Chapter 1.pdf", mimeType: "application/pdf", sizeBytes: 2048 }, TOKEN, f);
    expect("file" in out && out.file.name).toBe("Chapter 1.pdf");
    expect("file" in out && out.file.type).toBe("application/pdf");
    expect("file" in out && out.file.size).toBe(2048);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`https://www.googleapis.com/drive/v3/files/${ID}?alt=media`);
    expect(new Headers(calls[0].init.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(calls[0].init.credentials).toBe("omit");
    expect(calls[0].init.referrerPolicy).toBe("no-referrer");
  });

  it("exports a Google Doc as PDF", async () => {
    const { f, calls } = fakeFetch(bytes(500));
    const out = await pickedToFile({ id: ID, name: "Notes", mimeType: "application/vnd.google-apps.document" }, TOKEN, f);
    expect("file" in out && out.file.name).toBe("Notes.pdf");
    expect(calls[0].url).toBe(`https://www.googleapis.com/drive/v3/files/${ID}/export?mimeType=application%2Fpdf`);
  });

  it("refuses a file too big before downloading it", async () => {
    const { f, calls } = fakeFetch(bytes(1));
    const out = await pickedToFile({ id: ID, name: "big.zip", mimeType: "application/zip", sizeBytes: 30 * 1024 * 1024 }, TOKEN, f);
    expect(out).toEqual({ name: "big.zip", refusal: "The file is too big (25 MB at most)" });
    expect(calls).toHaveLength(0);
  });

  it("refuses a kind not allowed before downloading it", async () => {
    const { f, calls } = fakeFetch(bytes(10));
    for (const name of ["page.html", "logo.svg", "photo.heic", "run.exe"]) {
      const out = await pickedToFile({ id: ID, name, mimeType: "application/octet-stream", sizeBytes: 10 }, TOKEN, f);
      expect("refusal" in out, name).toBe(true);
    }
    expect(calls).toHaveLength(0);
  });

  it("refuses an export that turns out too big (size unknown before)", async () => {
    const { f } = fakeFetch(bytes(26 * 1024 * 1024));
    const out = await pickedToFile({ id: ID, name: "Huge deck", mimeType: "application/vnd.google-apps.presentation" }, TOKEN, f);
    expect(out).toEqual({ name: "Huge deck.pdf", refusal: "The file is too big (25 MB at most)" });
  });

  it("stops reading when Google says the file is too big", async () => {
    let read = false;
    const { f } = fakeFetch(() => {
      // highWaterMark 0: the stream is pulled only when someone reads it.
      const body = new ReadableStream({ pull() { read = true; } }, { highWaterMark: 0 });
      return new Response(body, { status: 200, headers: { "Content-Length": String(40 * 1024 * 1024) } });
    });
    const out = await pickedToFile({ id: ID, name: "Notes", mimeType: "application/vnd.google-apps.document" }, TOKEN, f);
    expect("refusal" in out).toBe(true);
    expect(read).toBe(false);
  });

  it("says plainly when Google won't give the file", async () => {
    const no = (status: number) => fakeFetch(() => new Response("{}", { status })).f;
    expect(await pickedToFile({ id: ID, name: "a.pdf", mimeType: "application/pdf" }, TOKEN, no(403))).toEqual({ name: "a.pdf", refusal: "Google Drive won't let this file be downloaded" });
    expect(await pickedToFile({ id: ID, name: "a.pdf", mimeType: "application/pdf" }, TOKEN, no(500))).toEqual({ name: "a.pdf", refusal: "Google Drive did not send this file. Try again" });
    const broken: Fetcher = async () => { throw new TypeError("Failed to fetch"); };
    expect(await pickedToFile({ id: ID, name: "a.pdf", mimeType: "application/pdf" }, TOKEN, broken)).toEqual({ name: "a.pdf", refusal: "Google Drive did not send this file. Try again" });
  });

  it("never puts a strange id into the address", async () => {
    const { f, calls } = fakeFetch(bytes(10));
    for (const id of ["../../oauth2/v3/userinfo", "x?alt=media&fields=*", "", "a b", "x".repeat(300)]) {
      const out = await pickedToFile({ id, name: "a.pdf", mimeType: "application/pdf" }, TOKEN, f);
      expect("refusal" in out, id).toBe(true);
    }
    expect(calls).toHaveLength(0);
  });

  it("cleans the name Google gives (no folders, no control letters)", async () => {
    const { f } = fakeFetch(bytes(10));
    const out = await pickedToFile({ id: ID, name: "dir/sub\\notes\u0007.pdf", mimeType: "application/pdf" }, TOKEN, f);
    expect("file" in out && out.file.name).toBe("notes.pdf");
  });
});

describe("the Drive tab keeps nothing", () => {
  it("no file of the Drive page uses any browser storage or cookies", () => {
    const dir = path.resolve(__dirname);
    const files = fs.readdirSync(dir).filter((n) => /\.(ts|tsx)$/.test(n) && !n.endsWith(".test.ts"));
    files.push("../../drive.html");
    expect(files.length).toBeGreaterThan(3);
    for (const n of files) {
      const src = fs.readFileSync(path.join(dir, n), "utf8");
      expect(src, n).not.toMatch(/localStorage|sessionStorage|indexedDB|document\.cookie|caches\.|serviceWorker/);
    }
  });

  it("the token is sent only to Google's file address", () => {
    const src = fs.readFileSync(path.join(__dirname, "fetchFiles.ts"), "utf8") + fs.readFileSync(path.join(__dirname, "main.ts"), "utf8");
    expect(src.match(/Bearer/g)).toHaveLength(1);
    expect(fs.readFileSync(path.join(__dirname, "main.ts"), "utf8")).not.toMatch(/fetch\(\s*["'`]\/api\/(?!drive\/config)/);
  });
});
