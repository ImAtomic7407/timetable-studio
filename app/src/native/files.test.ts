import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const plugin = vi.hoisted(() => ({ save: vi.fn(), print: vi.fn() }));
let native = false;
vi.mock("./platform", () => ({ isNative: () => native }));
vi.mock("@capacitor/core", () => ({ registerPlugin: () => plugin }));

import { printPage, safeName, saveFile } from "./files";

beforeEach(() => {
  native = false;
  plugin.save.mockReset().mockResolvedValue({ name: "x" });
  plugin.print.mockReset().mockResolvedValue(undefined);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("safeName", () => {
  it("keeps an ordinary file name", () => {
    expect(safeName("Teacher attendance 2026-11-01 to 2026-11-21.xlsx")).toBe("Teacher attendance 2026-11-01 to 2026-11-21.xlsx");
  });
  it("never lets a name climb out of the downloads folder", () => {
    expect(safeName("../../data/edu.example.app/x.xlsx")).toBe("x.xlsx");
    expect(safeName("..\\..\\x.csv")).toBe("x.csv");
    expect(safeName("..")).toBe("file");
    expect(safeName(".hidden")).toBe("hidden");
  });
  it("drops control and reserved characters and keeps the length sane", () => {
    expect(safeName("a\u0000b:c*?\"<>|.csv")).toBe("abc.csv");
    expect(safeName("")).toBe("file");
    const long = safeName("n".repeat(300) + ".pdf");
    expect(long.length).toBeLessThanOrEqual(120);
    expect(long.endsWith(".pdf")).toBe(true);
  });
});

describe("saveFile in a browser", () => {
  it("hands the file to the browser's downloads under a safe name", async () => {
    const clicked: string[] = [];
    const a = { href: "", download: "", click() { clicked.push(this.download); }, remove() {} };
    vi.stubGlobal("document", { createElement: () => a, body: { appendChild: () => {} } });
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    await saveFile(new Blob(["a,b"], { type: "text/csv" }), "../x.csv");
    expect(clicked).toEqual(["x.csv"]);
    expect(plugin.save).not.toHaveBeenCalled();
  });
});

describe("saveFile in the phone app", () => {
  it("sends the bytes to the app, which saves them in Downloads and opens them", async () => {
    native = true;
    await saveFile(new Blob(["a,b"], { type: "text/csv" }), "Class 1.csv");
    expect(plugin.save).toHaveBeenCalledWith({ name: "Class 1.csv", mime: "text/csv", data: btoa("a,b"), open: true, keep: true });
  });
  it("opens a file only to read it without adding it to Downloads", async () => {
    native = true;
    await saveFile(new Blob(["%PDF"], { type: "application/pdf" }), "Unit 1.pdf", { keep: false });
    expect(plugin.save.mock.calls[0][0]).toMatchObject({ name: "Unit 1.pdf", open: true, keep: false });
  });
  it("can save without opening", async () => {
    native = true;
    await saveFile(new Blob(["x"]), "a.png", { open: false });
    expect(plugin.save.mock.calls[0][0]).toMatchObject({ name: "a.png", mime: "application/octet-stream", open: false });
  });
  it("refuses a file too big to pass to the phone", async () => {
    native = true;
    const big = { size: 51 * 1024 * 1024, type: "application/pdf" } as Blob;
    await expect(saveFile(big, "big.pdf")).rejects.toThrow(/too big/i);
    expect(plugin.save).not.toHaveBeenCalled();
  });
  it("says to update the app when this phone's app cannot save yet", async () => {
    native = true;
    plugin.save.mockRejectedValue(Object.assign(new Error("not implemented"), { code: "UNIMPLEMENTED" }));
    await expect(saveFile(new Blob(["x"]), "a.csv")).rejects.toThrow(/update the DMU app/i);
  });
});

describe("printPage", () => {
  it("uses the browser's print in a browser", async () => {
    const print = vi.fn();
    vi.stubGlobal("window", { print, alert: vi.fn() });
    await printPage("Records");
    expect(print).toHaveBeenCalled();
    expect(plugin.print).not.toHaveBeenCalled();
  });
  it("opens the phone's own printing (with Save as PDF) in the app", async () => {
    native = true;
    const print = vi.fn();
    vi.stubGlobal("window", { print, alert: vi.fn() });
    await printPage("Records");
    expect(plugin.print).toHaveBeenCalledWith({ title: "Records" });
    expect(print).not.toHaveBeenCalled();
  });
});
