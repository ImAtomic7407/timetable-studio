import { describe, expect, it } from "vitest";
import { channelName, idFromHash, newChannelId, readDriveMsg } from "./channel";

const file = (n: string) => new File(["x"], n, { type: "application/pdf" });

describe("the line between the post tab and the Drive tab", () => {
  it("makes a fresh 24-letter id each time, safe in a URL", () => {
    const a = newChannelId();
    const b = newChannelId();
    expect(a).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(a).not.toBe(b);
    expect(channelName(a)).toBe(`tts-drive:${a}`);
  });

  it("reads the id only from #c=<24 letters>", () => {
    const id = newChannelId();
    expect(idFromHash(`#c=${id}`)).toBe(id);
    expect(idFromHash("#c=short")).toBeNull();
    expect(idFromHash(`#c=${id}x`)).toBeNull();
    expect(idFromHash(`#x=${id}`)).toBeNull();
    expect(idFromHash("")).toBeNull();
    expect(idFromHash(`#c=${id.slice(0, 23)}!`)).toBeNull();
  });

  it("accepts the four messages it knows", () => {
    expect(readDriveMsg({ v: 1, t: "ready?" })).toEqual({ v: 1, t: "ready?" });
    expect(readDriveMsg({ v: 1, t: "here" })).toEqual({ v: 1, t: "here" });
    expect(readDriveMsg({ v: 1, t: "got", count: 2 })).toEqual({ v: 1, t: "got", count: 2 });
    const files = [file("a.pdf"), file("b.pdf")];
    expect(readDriveMsg({ v: 1, t: "files", files })).toEqual({ v: 1, t: "files", files });
  });

  it("refuses anything else, and never carries a token", () => {
    expect(readDriveMsg(null)).toBeNull();
    expect(readDriveMsg("files")).toBeNull();
    expect(readDriveMsg({ v: 2, t: "here" })).toBeNull();
    expect(readDriveMsg({ v: 1, t: "token", token: "ya29" })).toBeNull();
    expect(readDriveMsg({ v: 1, t: "files", files: "a.pdf" })).toBeNull();
    expect(readDriveMsg({ v: 1, t: "files", files: [file("a.pdf"), { name: "b.pdf" }] })).toBeNull();
    expect(readDriveMsg({ v: 1, t: "files", files: Array.from({ length: 11 }, (_, i) => file(`${i}.pdf`)) })).toBeNull();
    expect(readDriveMsg({ v: 1, t: "files", files: [] })).toBeNull();
    expect(readDriveMsg({ v: 1, t: "got", count: -1 })).toBeNull();
    expect(readDriveMsg({ v: 1, t: "got", count: "2" })).toBeNull();
    // Extra fields are dropped, so nothing else rides along.
    expect(readDriveMsg({ v: 1, t: "here", token: "ya29" })).toEqual({ v: 1, t: "here" });
  });
});
