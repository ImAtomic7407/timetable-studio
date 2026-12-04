import { afterEach, describe, expect, it, vi } from "vitest";
import { keepsCopy, usesCopy } from "./platform";

// Owner decision 2026-11-23: only the phone app keeps the person's sealed copy. A browser (website) keeps nothing,
// for students and teachers too, so it works only while the college answers.
describe("the sealed copy is the phone app's alone", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** A browser that could carry a copy: service worker, IndexedDB and WebCrypto all there. */
  function ableBrowser() {
    vi.stubGlobal("navigator", { ...globalThis.navigator, serviceWorker: {} });
    vi.stubGlobal("indexedDB", {});
    vi.stubGlobal("crypto", { subtle: {} });
  }

  it("a browser never keeps one, even one able to", () => {
    ableBrowser();
    expect(keepsCopy()).toBe(false);
  });
  it("a browser never answers a read from one", () => {
    ableBrowser();
    expect(usesCopy()).toBe(false);
  });
});
