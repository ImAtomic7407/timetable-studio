import { registerPlugin } from "@capacitor/core";
import { isNative } from "./platform";

/**
 * Saving and printing, in a browser and in the phone app alike.
 *
 * The phone app shows the pages in Android's WebView, which has no print dialog
 * and ignores <a download> for a file made on the page. Inside the app both go
 * to DmuFilesPlugin (mobile/android/.../DmuFilesPlugin.java): the file is saved
 * in the phone's Downloads and opened, and printing uses Android's own print
 * screen (which can also save a PDF). In a browser nothing changes.
 */
interface DmuFiles {
  save(o: { name: string; mime: string; data: string; open: boolean; keep: boolean }): Promise<{ name: string }>;
  print(o: { title: string }): Promise<void>;
}
const DmuFiles = registerPlugin<DmuFiles>("DmuFiles");

/** The largest file handed to the phone (material is at most 25 MB). */
const MAX_BYTES = 50 * 1024 * 1024;
const MAX_NAME = 120;

/** A file name that stays inside the downloads folder and reads the same on every phone. */
export function safeName(name: string): string {
  const base = (name.split(/[\\/]/).pop() ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f:*?"<>|]/g, "")
    .trim()
    .replace(/^\.+/, "");
  if (!base) return "file";
  if (base.length <= MAX_NAME) return base;
  const dot = base.lastIndexOf(".");
  const ext = dot > 0 && base.length - dot <= 10 ? base.slice(dot) : "";
  return base.slice(0, MAX_NAME - ext.length) + ext;
}

async function base64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function appTooOld(e: unknown): boolean {
  return (e as { code?: string })?.code === "UNIMPLEMENTED" || /not implemented/i.test(String((e as Error)?.message));
}

/**
 * Save a file the page made (Excel, CSV, cards, class material).
 * In the phone app `open` (default true) also opens it, and `keep: false` opens it
 * from the app's own short-lived folder instead of adding it to Downloads (for
 * reading a file, not saving it). A browser shows it in its downloads either way.
 */
export async function saveFile(blob: Blob, name: string, opts: { open?: boolean; keep?: boolean } = {}): Promise<void> {
  const fileName = safeName(name);
  if (!isNative()) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return;
  }
  if (blob.size > MAX_BYTES) throw new Error("This file is too big to save on a phone. Save it from a computer.");
  try {
    await DmuFiles.save({ name: fileName, mime: blob.type || "application/octet-stream", data: await base64(blob), open: opts.open ?? true, keep: opts.keep ?? true });
  } catch (e) {
    if (appTooOld(e)) throw new Error("Update the DMU app to save files on this phone.");
    throw new Error("The file could not be saved on this phone.");
  }
}

/** Print the page as it stands (its print layout), or save it as a PDF. */
export async function printPage(title: string = document.title): Promise<void> {
  if (!isNative()) { window.print(); return; }
  try {
    await DmuFiles.print({ title: title || "DMU" });
  } catch (e) {
    window.alert(appTooOld(e) ? "Update the DMU app to print from this phone." : "Printing could not open on this phone.");
  }
}
