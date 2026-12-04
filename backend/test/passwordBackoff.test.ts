import { describe, expect, it } from "vitest";
import { FREE_TRIES, MAX_WAIT_MS, QUIET_MS, describeWait, passwordBackoff, waitAfter } from "../src/auth/passwordBackoff.js";

const clock = () => {
  let t = 1_000_000;
  return { now: () => t, pass: (ms: number) => { t += ms; } };
};

describe("password wait after wrong passwords", () => {
  it("lets the first five wrong passwords through, then grows to five minutes and never past it", () => {
    expect([1, 2, 3, 4].map(waitAfter)).toEqual([0, 0, 0, 0]);
    expect([5, 6, 7, 8, 9, 10, 11, 30].map((n) => waitAfter(n) / 1000)).toEqual([15, 30, 60, 120, 240, 300, 300, 300]);
    expect(waitAfter(1000)).toBe(MAX_WAIT_MS);
  });

  it("refuses while the wait runs and goes ahead once it is over", () => {
    const c = clock();
    const b = passwordBackoff(c.now);
    for (let i = 0; i < FREE_TRIES - 1; i++) { b.wrong("dev"); expect(b.waitLeft("dev")).toBe(0); }
    b.wrong("dev");
    expect(b.waitLeft("dev")).toBe(15_000);
    c.pass(14_999);
    expect(b.waitLeft("dev")).toBe(1);
    c.pass(1);
    expect(b.waitLeft("dev")).toBe(0);
    b.wrong("dev");
    expect(b.waitLeft("dev")).toBe(30_000);
  });

  it("is kept per account: one account's wait never holds back another", () => {
    const c = clock();
    const b = passwordBackoff(c.now);
    for (let i = 0; i < 8; i++) b.wrong("dev");
    expect(b.waitLeft("dev")).toBeGreaterThan(0);
    expect(b.waitLeft("registrar")).toBe(0);
  });

  it("starts again from nothing after the right password", () => {
    const c = clock();
    const b = passwordBackoff(c.now);
    for (let i = 0; i < FREE_TRIES; i++) b.wrong("dev");
    b.right("dev");
    expect(b.waitLeft("dev")).toBe(0);
    b.wrong("dev");
    expect(b.waitLeft("dev")).toBe(0);
  });

  it("forgets old wrong passwords after a quiet spell, but never cuts a running wait short", () => {
    const c = clock();
    const b = passwordBackoff(c.now);
    for (let i = 0; i < 12; i++) b.wrong("dev");
    expect(b.waitLeft("dev")).toBe(MAX_WAIT_MS);
    c.pass(MAX_WAIT_MS);
    expect(b.waitLeft("dev")).toBe(0);
    b.wrong("dev"); // still counted: the next wait is the longest again
    expect(b.waitLeft("dev")).toBe(MAX_WAIT_MS);
    c.pass(QUIET_MS);
    b.wrong("dev");
    expect(b.waitLeft("dev")).toBe(0);
  });

  it("says the wait in plain words", () => {
    expect(describeWait(15_000)).toBe("15 seconds");
    expect(describeWait(60_000)).toBe("1 minute");
    expect(describeWait(90_500)).toBe("1 minute 31 seconds");
    expect(describeWait(300_000)).toBe("5 minutes");
    expect(describeWait(1)).toBe("1 second");
  });
});
