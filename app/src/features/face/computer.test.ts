import { describe, expect, it } from "vitest";
import { isComputer, type DeviceHints } from "./computer";

const hints = (over: Partial<DeviceHints>): DeviceHints => ({
  userAgent: "",
  maxTouchPoints: 0,
  coarsePointer: false,
  finePointerAvailable: true,
  ...over,
});

const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36";
const ANDROID_TABLET = "Mozilla/5.0 (Linux; Android 14; SM-X900) AppleWebKit/537.36 Chrome/130.0 Safari/537.36";

describe("isComputer", () => {
  it("accepts a Mac and a Windows laptop", () => {
    expect(isComputer(hints({ userAgent: MAC }))).toBe(true);
    expect(isComputer(hints({ userAgent: WINDOWS }))).toBe(true);
  });

  it("accepts a touch-screen laptop that also has a trackpad", () => {
    expect(isComputer(hints({ userAgent: WINDOWS, maxTouchPoints: 10, coarsePointer: true, finePointerAvailable: true }))).toBe(true);
  });

  it("refuses phones and Android tablets", () => {
    expect(isComputer(hints({ userAgent: IPHONE, maxTouchPoints: 5, coarsePointer: true, finePointerAvailable: false }))).toBe(false);
    expect(isComputer(hints({ userAgent: ANDROID, maxTouchPoints: 5, coarsePointer: true, finePointerAvailable: false }))).toBe(false);
    expect(isComputer(hints({ userAgent: ANDROID_TABLET, maxTouchPoints: 5, coarsePointer: true, finePointerAvailable: false }))).toBe(false);
  });

  it("refuses an iPad that asks for the desktop site", () => {
    expect(isComputer(hints({ userAgent: MAC, maxTouchPoints: 5, coarsePointer: true, finePointerAvailable: false }))).toBe(false);
  });

  it("refuses a touch-only device with an unknown name", () => {
    expect(isComputer(hints({ userAgent: "SomeNewSlate/1.0", coarsePointer: true, finePointerAvailable: false }))).toBe(false);
  });
});
