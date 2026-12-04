import { readDriveMsg, type DriveMsg } from "./channel";

/** The Drive tab's side of the line to the post tab (the post's side: features/files/driveLink.ts). */

export type Port = { postMessage(m: DriveMsg): void; onmessage: ((ev: { data: unknown }) => void) | null };

/** How long to wait for the post tab to answer before saying it was closed. */
export const ANSWER_MS = 1500;

/** Ask whether the post tab is still open: true when it answers in time. */
export function findPostTab(port: Port, waitMs = ANSWER_MS, timer: typeof setTimeout = setTimeout): Promise<boolean> {
  return new Promise((resolve) => {
    const t = timer(() => { port.onmessage = null; resolve(false); }, waitMs);
    port.onmessage = (ev) => {
      if (readDriveMsg(ev.data)?.t !== "here") return;
      clearTimeout(t);
      port.onmessage = null;
      resolve(true);
    };
    port.postMessage({ v: 1, t: "ready?" });
  });
}

/** Send the files; true when the post tab says it got them all. */
export function sendFiles(port: Port, files: File[], waitMs = ANSWER_MS * 2, timer: typeof setTimeout = setTimeout): Promise<boolean> {
  return new Promise((resolve) => {
    const t = timer(() => { port.onmessage = null; resolve(false); }, waitMs);
    port.onmessage = (ev) => {
      const m = readDriveMsg(ev.data);
      if (m?.t !== "got") return;
      clearTimeout(t);
      port.onmessage = null;
      resolve(m.count === files.length);
    };
    port.postMessage({ v: 1, t: "files", files });
  });
}
