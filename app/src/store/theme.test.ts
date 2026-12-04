import { beforeEach, describe, expect, it } from "vitest";
import { isThemePref, lastLook, lookFor, prefOf, takeOldChoice, DEFAULT_LOOK, LAST_LOOK } from "./theme";
import { toAppUser } from "../data/domains/auth/authMap";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
});

const safeUser = (theme?: string) => ({
  id: "u1", username: "sara", name: "Sara", isActive: true, teacherId: null,
  lastLoginAt: null, createdAt: "2026-10-11T00:00:00Z", role: { id: "r", key: "dev", name: "Developer" },
  ...(theme === undefined ? {} : { theme }),
});

describe("light or dark", () => {
  it("auto follows the device; a fixed choice does not", () => {
    expect(lookFor("auto", true)).toBe("dark");
    expect(lookFor("auto", false)).toBe("light");
    expect(lookFor("dark", false)).toBe("dark");
    expect(lookFor("light", true)).toBe("light");
  });

  it("takes the account's choice from the server, and auto when it sends none or nonsense", () => {
    expect(toAppUser(safeUser("dark")).theme).toBe("dark");
    expect(toAppUser(safeUser("auto")).theme).toBe("auto");
    expect(toAppUser(safeUser()).theme).toBe("auto");
    expect(toAppUser(safeUser("blue")).theme).toBe("auto");
    expect(isThemePref("light")).toBe(true);
    expect(isThemePref("")).toBe(false);
  });

  it("signed out, keeps the look this browser showed last", () => {
    expect(lastLook()).toBeNull();
    store.set(LAST_LOOK, "dark");
    expect(lastLook()).toBe("dark");
    store.set(LAST_LOOK, "auto");
    expect(lastLook()).toBeNull();
  });

  it("carries over an old per-browser choice once, then forgets it", () => {
    store.set("tts.theme.u1", "dark");
    expect(takeOldChoice("u1")).toBe("dark");
    expect(store.has("tts.theme.u1")).toBe(false);
    expect(takeOldChoice("u1")).toBeNull();
    store.set("tts.theme.u1", "auto");
    expect(takeOldChoice("u1")).toBeNull();
    expect(store.has("tts.theme.u1")).toBe(false);
  });
});

describe("light by default", () => {
  it("opens light when nothing was ever chosen, on any device", () => {
    expect(DEFAULT_LOOK).toBe("light");
    expect(prefOf(undefined, null)).toBe("light");
    expect(lookFor(prefOf(null, null), true)).toBe("light");
  });
  it("keeps a look someone picked, and the browser's last look before sign-in", () => {
    expect(prefOf("dark", null)).toBe("dark");
    expect(prefOf("auto", "light")).toBe("auto");
    expect(prefOf(undefined, "dark")).toBe("dark");
  });
});
