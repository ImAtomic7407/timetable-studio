import { beforeEach, describe, expect, it } from "vitest";
import { AWAY_MS, awayLong, decideBack, isOutsideLink, statusIcons } from "./rules";
import { handleBack, pushBack, registerHome, resetBack, backDepth } from "./back";
import { isNative } from "./platform";

describe("decideBack", () => {
  const base = { stackSize: 0, onHomeTab: true, lastPressAt: null as number | null, now: 10_000 };
  it("closes what is open first", () => { expect(decideBack({ ...base, stackSize: 2, onHomeTab: false })).toBe("pop"); });
  it("steps back along the trail before going home", () => {
    expect(decideBack({ ...base, trailDepth: 3, onHomeTab: false })).toBe("trail");
    expect(decideBack({ ...base, trailDepth: 1 })).toBe("trail");
    expect(decideBack({ ...base, stackSize: 1, trailDepth: 3 })).toBe("pop");
    expect(decideBack({ ...base, trailDepth: 0, onHomeTab: false })).toBe("home");
  });
  it("goes home from another tab", () => { expect(decideBack({ ...base, onHomeTab: false })).toBe("home"); });
  it("hints on the first press at home", () => { expect(decideBack(base)).toBe("hint"); });
  it("leaves only on a second press within 2 seconds", () => {
    expect(decideBack({ ...base, lastPressAt: 8_100 })).toBe("exit");
    expect(decideBack({ ...base, lastPressAt: 8_000 })).toBe("exit");
    expect(decideBack({ ...base, lastPressAt: 7_999 })).toBe("hint");
  });
});

describe("back stack", () => {
  beforeEach(() => resetBack());
  it("pops the newest, then goes home, then hints, then exits", () => {
    const log: string[] = [];
    let atHome = false;
    registerHome({ isHome: () => atHome, goHome: () => { log.push("home"); atHome = true; } });
    // As the hook does: closing something takes it off the stack.
    const offA = pushBack(() => { log.push("a"); offA(); });
    const offB = pushBack(() => { log.push("b"); offB(); });
    expect(handleBack(1000)).toBe("pop"); // b
    offB(); // taking it off twice is harmless
    expect(backDepth()).toBe(1);
    expect(handleBack(1100)).toBe("pop"); // a
    expect(handleBack(1200)).toBe("home");
    expect(handleBack(1300)).toBe("hint");
    expect(handleBack(2000)).toBe("exit");
    expect(log).toEqual(["b", "a", "home"]);
  });
  it("a second press after more than 2 seconds only hints again", () => {
    registerHome({ isHome: () => true, goHome: () => {} });
    expect(handleBack(1000)).toBe("hint");
    expect(handleBack(3500)).toBe("hint");
  });
});

describe("other rules", () => {
  it("is not native in a test browser", () => { expect(isNative()).toBe(false); });
  it("away more than 5 minutes", () => {
    expect(awayLong(null, 99)).toBe(false);
    expect(awayLong(0, AWAY_MS)).toBe(false);
    expect(awayLong(0, AWAY_MS + 1)).toBe(true);
  });
  it("icons follow the look", () => {
    expect(statusIcons("light")).toBe("dark-icons");
    expect(statusIcons("dark")).toBe("light-icons");
  });
  it("only web links go to the browser tab", () => {
    expect(isOutsideLink("https://example.org/a")).toBe(true);
    expect(isOutsideLink("javascript:alert(1)")).toBe(false);
    expect(isOutsideLink("not a link")).toBe(false);
  });
});
