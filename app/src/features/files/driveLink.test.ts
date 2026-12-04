import { describe, expect, it, vi } from "vitest";
import { channelName } from "../../drive/channel";
import { openDrive, type DriveLinkIo } from "./driveLink";

/** A stand-in for BroadcastChannel that records what is posted and lets a test speak from the other tab. */
function fake() {
  const posted: unknown[] = [];
  const opened: { url: string; target: string; features: string }[] = [];
  let name = "";
  let closed = 0;
  let listener: ((ev: { data: unknown }) => void) | null = null;
  const io: DriveLinkIo = {
    newId: () => "A".repeat(24),
    channel: (n) => {
      name = n;
      return {
        postMessage: (m: unknown) => { posted.push(m); },
        close: () => { closed++; },
        get onmessage() { return listener; },
        set onmessage(fn: ((ev: { data: unknown }) => void) | null) { listener = fn; },
      };
    },
    open: (url, target, features) => { opened.push({ url, target, features }); },
  };
  return { io, posted, opened, say: (data: unknown) => listener?.({ data }), channel: () => name, closed: () => closed };
}
const file = (n: string) => new File(["x"], n);

describe("the line to the Drive tab", () => {
  it("opens /drive.html in a new tab with the channel id in the hash and no opener", () => {
    const t = fake();
    openDrive(() => {}, t.io);
    expect(t.opened).toEqual([{ url: `/drive.html#c=${"A".repeat(24)}`, target: "_blank", features: "noopener" }]);
    expect(t.channel()).toBe(channelName("A".repeat(24)));
  });

  it("answers ready? with here, and hands over files then says got", () => {
    const t = fake();
    const onFiles = vi.fn();
    openDrive(onFiles, t.io);
    t.say({ v: 1, t: "ready?" });
    const files = [file("a.pdf"), file("b.png")];
    t.say({ v: 1, t: "files", files });
    expect(t.posted).toEqual([{ v: 1, t: "here" }, { v: 1, t: "got", count: 2 }]);
    expect(onFiles).toHaveBeenCalledOnce();
    expect(onFiles.mock.calls[0][0]).toEqual(files);
  });

  it("ignores anything the Drive line does not allow", () => {
    const t = fake();
    const onFiles = vi.fn();
    openDrive(onFiles, t.io);
    t.say({ v: 2, t: "files", files: [file("a.pdf")] });
    t.say({ v: 1, t: "files", files: ["not a file"] });
    t.say({ v: 1, t: "files", files: Array.from({ length: 11 }, (_, i) => file(`${i}.pdf`)) });
    t.say({ v: 1, t: "files", files: [] });
    t.say({ v: 1, t: "token", token: "ya29.x" });
    t.say("files");
    t.say(null);
    t.say({ v: 1, t: "here" });
    t.say({ v: 1, t: "got", count: 1 });
    expect(onFiles).not.toHaveBeenCalled();
    expect(t.posted).toEqual([]);
  });

  it("stops listening when asked, as the form closes", () => {
    const t = fake();
    const stop = openDrive(() => {}, t.io);
    expect(t.closed()).toBe(0);
    stop();
    expect(t.closed()).toBe(1);
    expect(t.say({ v: 1, t: "ready?" })).toBeUndefined();
    expect(t.posted).toEqual([]);
  });
});
