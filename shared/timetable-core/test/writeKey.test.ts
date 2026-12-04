import { describe, expect, it } from "vitest";
import { WRITE_KEY, fileKey, postKey } from "../src/writeKey";

// The phone and the forms make one key per try (22 URL-safe letters, `newItemId`) and derive a key for
// each file and for the post from it. The server refuses any key outside WRITE_KEY, so every derived key
// must stay inside it, or nothing with files can ever be posted.
const base = "Ab3_-xY9Ab3_-xY9Ab3_-x"; // 22 letters, like newItemId()

describe("keys for a write sent once", () => {
  it("a file's and a post's key, made from a try's key, are keys the server takes", () => {
    for (let i = 0; i < 10; i++) expect(WRITE_KEY.test(fileKey(base, i))).toBe(true);
    expect(WRITE_KEY.test(postKey(base))).toBe(true);
  });

  it("each file of a post, and the post itself, get different keys", () => {
    const keys = [...Array.from({ length: 10 }, (_, i) => fileKey(base, i)), postKey(base)];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("refuses a colon, a space, an empty key and one longer than 64", () => {
    expect(WRITE_KEY.test(`${base}:f0`)).toBe(false);
    expect(WRITE_KEY.test("a b")).toBe(false);
    expect(WRITE_KEY.test("")).toBe(false);
    expect(WRITE_KEY.test("a".repeat(65))).toBe(false);
  });
});
