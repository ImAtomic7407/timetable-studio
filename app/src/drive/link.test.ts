import { describe, expect, it } from "vitest";
import type { DriveMsg } from "./channel";
import { findPostTab, sendFiles, type Port } from "./link";

function fakePort(answer: (m: DriveMsg, port: Port) => void) {
  const sent: DriveMsg[] = [];
  const port: Port = {
    onmessage: null,
    postMessage(m) {
      sent.push(m);
      queueMicrotask(() => answer(m, port));
    },
  };
  return { port, sent };
}
const say = (port: Port, data: unknown) => port.onmessage?.({ data });

describe("the Drive tab finds its post", () => {
  it("asks, and goes on when the post tab answers", async () => {
    const { port, sent } = fakePort((m, p) => { if (m.t === "ready?") say(p, { v: 1, t: "here" }); });
    expect(await findPostTab(port, 50)).toBe(true);
    expect(sent).toEqual([{ v: 1, t: "ready?" }]);
    expect(port.onmessage).toBeNull();
  });

  it("says the post was closed when nobody answers, and ignores look-alikes", async () => {
    const { port } = fakePort((_m, p) => { say(p, { v: 2, t: "here" }); say(p, { t: "here" }); say(p, "here"); });
    expect(await findPostTab(port, 20)).toBe(false);
  });

  it("hands the files over and waits for the post to say it got them all", async () => {
    const files = [new File(["a"], "a.pdf"), new File(["b"], "b.pdf")];
    const { port, sent } = fakePort((m, p) => { if (m.t === "files") say(p, { v: 1, t: "got", count: m.files.length }); });
    expect(await sendFiles(port, files, 50)).toBe(true);
    expect(sent).toEqual([{ v: 1, t: "files", files }]);
  });

  it("does not claim success when the post took fewer or never answered", async () => {
    const files = [new File(["a"], "a.pdf"), new File(["b"], "b.pdf")];
    expect(await sendFiles(fakePort((_m, p) => say(p, { v: 1, t: "got", count: 1 })).port, files, 50)).toBe(false);
    expect(await sendFiles(fakePort(() => {}).port, files, 20)).toBe(false);
  });
});
