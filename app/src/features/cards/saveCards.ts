import type { CardFile } from "./cardFiles";
import { makeZip, type ZipEntry } from "./zip";
import { saveFile } from "../../native/files";

/** The parts of the browser's folder access the cards need (Chrome and Edge on a computer). */
type Writable = { write(data: Blob): Promise<void>; close(): Promise<void> };
type FileHandle = { createWritable(): Promise<Writable> };
export type FolderHandle = {
  name: string;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FolderHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandle>;
};
type Picker = (options: { id?: string; mode?: "read" | "readwrite"; startIn?: string }) => Promise<FolderHandle>;

/** Can this browser write straight into a folder the person picks? Elsewhere the cards come as a .zip. */
export const canPickFolder = () => typeof window !== "undefined" && typeof (window as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker === "function";

/**
 * Ask which folder to save into. Call it first thing after the tap: browsers
 * open the folder window only straight after one. Null when the window is
 * closed without picking.
 */
export async function pickFolder(): Promise<FolderHandle | null> {
  const picker = (window as unknown as { showDirectoryPicker: Picker }).showDirectoryPicker;
  try {
    return await picker({ id: "qr-cards", mode: "readwrite", startIn: "documents" });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") return null;
    throw e;
  }
}

/** Where the pictures go, one at a time, then what to tell the person. */
export interface CardSink {
  put(file: CardFile, png: Blob): Promise<void>;
  finish(): Promise<string>;
}

/** Into the picked folder, under a dated folder of its own, one folder per class. */
export function folderSink(picked: FolderHandle, root: string): CardSink {
  const folders = new Map<string, Promise<FolderHandle>>();
  const folder = (path: string[]): Promise<FolderHandle> => {
    const key = path.join("/");
    let f = folders.get(key);
    if (!f) {
      f = path.length === 0
        ? picked.getDirectoryHandle(root, { create: true })
        : folder(path.slice(0, -1)).then((up) => up.getDirectoryHandle(path[path.length - 1], { create: true }));
      folders.set(key, f);
    }
    return f;
  };
  return {
    async put(file, png) {
      const handle = await (await folder(file.folder)).getFileHandle(file.file, { create: true });
      const w = await handle.createWritable();
      await w.write(png);
      await w.close();
    },
    finish: async () => `In “${picked.name}”, in the folder “${root}”.`,
  };
}

/** Into one .zip that is downloaded at the end; unzipped it gives the same folders. */
export function zipSink(root: string, download: (zip: Blob, name: string) => void | Promise<void> = downloadBlob): CardSink {
  const entries: ZipEntry[] = [];
  return {
    async put(file, png) {
      entries.push({ path: [root, ...file.folder, file.file].join("/"), data: new Uint8Array(await png.arrayBuffer()) });
    },
    async finish() {
      await download(new Blob([makeZip(entries) as BlobPart], { type: "application/zip" }), `${root}.zip`);
      return `In your downloads, as “${root}.zip”. Unzip it to get the folders.`;
    },
  };
}

/**
 * Draw and save each card in turn, saying how far it got. Stops between cards
 * when asked to; the cards already saved stay saved. Returns how many were saved.
 */
export async function saveAll(
  files: CardFile[],
  sink: CardSink,
  draw: (f: CardFile) => Promise<Blob>,
  onStep: (saved: number, total: number) => void,
  stopped: () => boolean = () => false,
): Promise<number> {
  let saved = 0;
  for (const f of files) {
    if (stopped()) break;
    await sink.put(f, await draw(f));
    onStep(++saved, files.length);
  }
  return saved;
}

function downloadBlob(blob: Blob, name: string): Promise<void> {
  return saveFile(blob, name, { open: false });
}
