import { channelName, newChannelId, readDriveMsg, type DriveMsg } from "../../drive/channel";

/**
 * The post tab's side of the Google Drive tab (`/drive.html`, built apart from this app because Google's
 * sign-in does not work in a cross-origin isolated page). Only chosen files cross this line, never a
 * Google token. The channel is named by a fresh random id, and listened to only while the form is open.
 * Design: docs/superpowers/specs/2026-11-25-drive-upload-design.md.
 */

type Port = { postMessage(m: DriveMsg): void; close(): void; onmessage: ((ev: { data: unknown }) => void) | null };

/** What the browser provides; replaced in tests. */
export type DriveLinkIo = {
  newId(): string;
  channel(name: string): Port;
  open(url: string, target: string, features: string): void;
};

const browserIo: DriveLinkIo = {
  newId: newChannelId,
  channel: (name) => new BroadcastChannel(name) as unknown as Port,
  // No opener link: the tab and this page talk only over the named channel.
  open: (url, target, features) => { window.open(url, target, features); },
};

/**
 * Open the Drive tab and hand the files it sends to `onFiles`. Returns a function that stops listening
 * (the form calls it when it goes away). Anything the line does not allow is ignored.
 */
export function openDrive(onFiles: (files: File[]) => void, io: DriveLinkIo = browserIo): () => void {
  const id = io.newId();
  const port = io.channel(channelName(id));
  port.onmessage = (ev) => {
    const msg = readDriveMsg(ev.data);
    if (!msg) return;
    if (msg.t === "ready?") port.postMessage({ v: 1, t: "here" });
    else if (msg.t === "files") {
      onFiles(msg.files);
      port.postMessage({ v: 1, t: "got", count: msg.files.length });
    }
  };
  io.open(`/drive.html#c=${id}`, "_blank", "noopener");
  return () => { port.onmessage = null; port.close(); };
}
